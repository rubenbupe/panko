import { expect } from "bun:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export const ROOT = join(import.meta.dir, "..", "..");
export const SHARED = join(ROOT, "shared");

export function vector<T = any>(name: string): T {
  return JSON.parse(readFileSync(join(SHARED, "vectors", name), "utf8")) as T;
}
export function fixture<T = any>(name: string): T {
  return JSON.parse(readFileSync(join(SHARED, "fixtures", name), "utf8")) as T;
}

/**
 * A fixture and its per-language extensions: shared/fixtures/<name> plus every shared/fixtures/lang/<code>/<name>
 * (same shape; its cases default to `lang: <code>`). Arrays are concatenated; documents ({ cases, … }) are listed.
 */
export function fixtureDocs<T = any>(name: string): T[] {
  const docs: T[] = [fixture<T>(name)];
  const dir = join(SHARED, "fixtures", "lang");
  if (!existsSync(dir)) return docs;
  for (const code of readdirSync(dir).sort()) {
    const file = join(dir, code, name);
    if (!existsSync(file)) continue;
    const doc = JSON.parse(readFileSync(file, "utf8"));
    const withLang = (cases: any[]) => cases.map((c) => ({ lang: code, ...c }));
    docs.push((Array.isArray(doc) ? withLang(doc) : { ...doc, cases: withLang(doc.cases ?? []) }) as T);
  }
  return docs;
}
/** Every case of an array fixture, with its per-language extensions. */
export const fixtureCases = <T = any>(name: string): T[] => fixtureDocs<T[]>(name).flat();
export function sharedText(rel: string): string {
  return readFileSync(join(SHARED, rel), "utf8");
}

/** Subset comparison (shared/vectors/README.md "Common rules"). Returns the list of mismatches. */
export function subsetDiff(actual: unknown, expected: unknown, path = "$", exact = false): string[] {
  if (expected === null) return actual === null || actual === undefined ? [] : [`${path}: esperado null, obtenido ${JSON.stringify(actual)}`];
  if (typeof expected === "number") {
    return typeof actual === "number" && Math.abs(actual - expected) <= 1e-9 ? [] : [`${path}: esperado ${expected}, obtenido ${JSON.stringify(actual)}`];
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) return [`${path}: esperado array, obtenido ${JSON.stringify(actual)}`];
    if (actual.length !== expected.length) return [`${path}: longitud ${actual.length} ≠ ${expected.length} (${JSON.stringify(actual).slice(0, 300)})`];
    return expected.flatMap((e, i) => subsetDiff(actual[i], e, `${path}[${i}]`, exact));
  }
  if (typeof expected === "object") {
    if (!actual || typeof actual !== "object" || Array.isArray(actual)) return [`${path}: esperado objeto, obtenido ${JSON.stringify(actual)}`];
    const out: string[] = [];
    for (const [k, v] of Object.entries(expected as Record<string, unknown>)) out.push(...subsetDiff((actual as Record<string, unknown>)[k], v, `${path}.${k}`, exact));
    if (exact) for (const k of Object.keys(actual)) if (!(k in (expected as object))) out.push(`${path}.${k}: clave inesperada`);
    return out;
  }
  return actual === expected ? [] : [`${path}: esperado ${JSON.stringify(expected)}, obtenido ${JSON.stringify(actual)}`];
}

export function expectSubset(actual: unknown, expected: unknown, label = "", exact = false): void {
  const diff = subsetDiff(actual, expected, "$", exact);
  if (diff.length) throw new Error(`${label}\n  ${diff.slice(0, 10).join("\n  ")}`);
  expect(diff).toEqual([]);
}
