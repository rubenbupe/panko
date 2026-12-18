/** Nutrition as text ("Calorías: 320 kcal" per line) → schema.org object; unrecognized lines go to `other`. */
import { nutritionFieldOf, type NutritionField } from "../domain/lexicon";
import { splitLines } from "../domain/sections";

/** Lexicon nutrition field → schema.org key (labels of every lexicon are recognized: shared/data/lexicon). */
const NUTRITION_KEYS: Partial<Record<NutritionField, string>> = {
  calories: "calories",
  fat: "fatContent",
  saturatedFat: "saturatedFatContent",
  carbs: "carbohydrateContent",
  sugar: "sugarContent",
  fiber: "fiberContent",
  protein: "proteinContent",
  salt: "sodiumContent",
};

const clip = (s: string, max: number) => ([...s].length > max ? [...s].slice(0, max).join("") : s);

export function nutritionFromText(text: string | null | undefined): Record<string, string> | null {
  if (!text || !text.trim()) return null;
  const out: Record<string, string> = {};
  const other: string[] = [];
  for (const raw of splitLines(text)) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^([^:]+):\s*(.+)$/.exec(line);
    const field = m ? nutritionFieldOf(m[1]!) : null;
    const key = field ? NUTRITION_KEYS[field] : undefined;
    if (m && key && !(key in out)) out[key] = clip(m[2]!.trim(), 50);
    else other.push(line);
  }
  if (other.length) out.other = clip(other.join("\n"), 2000);
  return Object.keys(out).length ? out : null;
}
