/** Text ⇄ structured ingredient and step sections (AR §4.2; vectors sections.json). */
import { isSectionLine, parseIngredient, sectionTitle } from "./ingredient";
import type { CanonicalUnit } from "./ingredient";

export interface IngredientItem {
  text: string;
  quantity?: number | null;
  quantityMax?: number | null;
  unit?: CanonicalUnit | null;
  name?: string | null;
  note?: string | null;
  optional?: boolean;
}
export interface IngredientSection {
  name: string | null;
  items: IngredientItem[];
}
export interface StepItem {
  text: string;
  timers?: { seconds: number; label?: string | null }[];
  video?: { start: number; end?: number | null } | null;
  imageHash?: string | null;
  optional?: boolean;
}
export interface StepSection {
  name: string | null;
  items: StepItem[];
}

/** Structured fields of an ingredient from its text (`parseIngredient`). */
export function ingredientItem(text: string): IngredientItem {
  const p = parseIngredient(text);
  return {
    text: p.original,
    quantity: p.quantity,
    quantityMax: p.quantityMax,
    unit: p.unit,
    name: p.name.length ? p.name : null,
  };
}

export function toSections(lines: string[], kind: "ingredients"): IngredientSection[];
export function toSections(lines: string[], kind: "steps"): StepSection[];
export function toSections(lines: string[], kind: "ingredients" | "steps"): IngredientSection[] | StepSection[];
/** Text lines (text convention: trailing `:` or leading `#` = header) → sections. */
export function toSections(lines: string[], kind: "ingredients" | "steps"): IngredientSection[] | StepSection[] {
  const sections: { name: string | null; items: (IngredientItem | StepItem)[] }[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (isSectionLine(line)) {
      sections.push({ name: sectionTitle(line), items: [] });
      continue;
    }
    if (sections.length === 0) sections.push({ name: null, items: [] });
    sections[sections.length - 1]!.items.push(kind === "ingredients" ? ingredientItem(line) : { text: line });
  }
  return sections as IngredientSection[] | StepSection[];
}

/** Inverse: header `"<name>:"` and the items by their `text` (trimmed, no empties). */
export function fromSections(sections: { name: string | null; items: { text: string }[] }[]): string[] {
  const out: string[] = [];
  for (const s of sections) {
    if (s.name !== null && s.name.trim().length) out.push(`${s.name.trim()}:`);
    for (const it of s.items) {
      const t = it.text.trim();
      if (t) out.push(t);
    }
  }
  return out;
}

/** Multiline text → lines (splits on line breaks). */
export function splitLines(text: string): string[] {
  return text.split(/\r\n|\r|\n/);
}

/**
 * Text editor rule (AR §4.2 rule 1): lines whose text exactly matches an existing item keep
 * that item (with note, optional, timers, video, imageHash…); the rest are parsed.
 */
export function mergeEditedSections<T extends { text: string }>(
  lines: string[],
  kind: "ingredients" | "steps",
  previous: { name: string | null; items: T[] }[],
): IngredientSection[] | StepSection[] {
  const pool = new Map<string, T[]>();
  for (const s of previous) for (const it of s.items) pool.set(it.text, [...(pool.get(it.text) ?? []), it]);
  const fresh = toSections(lines, kind) as { name: string | null; items: { text: string }[] }[];
  for (const s of fresh) {
    s.items = s.items.map((it) => {
      const list = pool.get(it.text);
      if (list && list.length) return list.shift()!;
      return it;
    });
  }
  return fresh as IngredientSection[] | StepSection[];
}
