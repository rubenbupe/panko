/** Bundled schemas (no cross-file $ref) and a "strict" version for AI structured output (AR §8.6). */
import { schemas } from "./generated/schemas";
import { SCHEMA_BASE } from "./ajv";

type Json = Record<string, unknown>;

const byId = new Map<string, Json>(Object.values(schemas).map((s) => [String((s as Json).$id), s as unknown as Json]));

function resolve(ref: string, baseId: string): { node: Json; id: string } {
  const [path, pointer] = ref.split("#");
  const id = path ? new URL(path, baseId).href : baseId;
  const doc = byId.get(id);
  if (!doc) throw new Error(`unresolved $ref: ${ref}`);
  let node: unknown = doc;
  for (const part of (pointer ?? "").split("/").filter(Boolean)) node = (node as Json)[part];
  if (!node || typeof node !== "object") throw new Error(`$ref without target: ${ref}`);
  return { node: node as Json, id };
}

function inline(node: unknown, baseId: string, depth: number): unknown {
  if (depth > 64) throw new Error("$ref depth exceeded");
  if (Array.isArray(node)) return node.map((n) => inline(n, baseId, depth));
  if (!node || typeof node !== "object") return node;
  const obj = node as Json;
  if (typeof obj.$ref === "string") {
    const { node: target, id } = resolve(obj.$ref, baseId);
    const { $ref: _ignored, ...siblings } = obj;
    const resolved = inline(target, id, depth + 1) as Json;
    return Object.keys(siblings).length ? { ...resolved, ...(inline(siblings, baseId, depth) as Json) } : resolved;
  }
  const out: Json = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === "$defs" || k === "$schema" || k === "$id") continue;
    out[k] = k === "properties" ? Object.fromEntries(Object.entries(v as Json).map(([pk, pv]) => [pk, inline(pv, baseId, depth)])) : inline(v, baseId, depth);
  }
  return out;
}

/**
 * Schema without $ref (everything inlined) from a shared/schema file and an optional pointer,
 * e.g. `bundleSchema("panko-recipe.schema.json")` for the `$defs.PankoRecipe` of the MCP tools.
 */
export function bundleSchema(file: string, pointer?: string): Json {
  const id = SCHEMA_BASE + file;
  const doc = byId.get(id);
  if (!doc) throw new Error(`unknown schema: ${file}`);
  const source = pointer ? resolve(`#${pointer}`, id).node : doc;
  return inline(source, id, 0) as Json;
}

/** Keywords that the Claude API's structured output does not support (they are removed; full validation happens afterwards with ajv). */
const UNSUPPORTED = new Set([
  "minLength", "maxLength", "pattern", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf",
  "maxItems", "uniqueItems", "minProperties", "maxProperties", "propertyNames", "patternProperties", "default",
  "x-panko-writer", "format", "if", "then", "else", "not", "contains", "examples", "title",
]);

function strictify(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(strictify);
  if (!node || typeof node !== "object") return node;
  const obj = node as Json;
  const out: Json = {};
  for (const [k, v] of Object.entries(obj)) {
    if (UNSUPPORTED.has(k)) continue;
    if (k === "minItems" && typeof v === "number" && v > 1) {
      out[k] = 1;
      continue;
    }
    if (k === "properties") {
      out[k] = Object.fromEntries(Object.entries(v as Json).map(([pk, pv]) => [pk, strictify(pv)]));
      continue;
    }
    if (k === "allOf" && Array.isArray(v)) {
      // allOf with a reference + constraints: merged into a single object.
      const merged: Json = {};
      for (const part of v.map(strictify) as Json[]) {
        for (const [pk, pv] of Object.entries(part)) {
          if (pk === "required" && Array.isArray(merged.required)) merged.required = [...new Set([...(merged.required as string[]), ...(pv as string[])])];
          else if (pk === "properties" && merged.properties) merged.properties = { ...(merged.properties as Json), ...(pv as Json) };
          else merged[pk] = pv;
        }
      }
      Object.assign(out, merged);
      continue;
    }
    out[k] = strictify(v);
  }
  if ((out.type === "object" || (Array.isArray(out.type) && out.type.includes("object"))) && out.properties && !("additionalProperties" in out)) {
    out.additionalProperties = false;
  }
  return out;
}

/** "Strict" version of a schema for `output_config.format` (no $ref, additionalProperties:false, no unsupported keywords). */
export function toStrictSchema(schema: Json): Json {
  return strictify(schema) as Json;
}
