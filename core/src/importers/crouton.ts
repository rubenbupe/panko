/** Crouton: "Export recipes" `.zip` or loose `.crumb` files (docs/IMPORTERS.md §2; vectors crouton.json). */
import { base64ToBytes, oneLine, quantityText, hostOf, tagColor } from "./rules";
import type { ArchiveRecipe } from "./types";

type J = Record<string, unknown>;
const isObj = (v: unknown): v is J => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const int = (v: unknown) => Math.trunc(num(v));
const str = (v: unknown) => {
  const s = typeof v === "string" ? v.trim() : "";
  return s.length ? s : null;
};

function ordered(v: unknown): J[] {
  return (Array.isArray(v) ? v : [])
    .filter(isObj)
    .map((el, i) => ({ el, i }))
    .sort((a, b) => int(a.el.order) - int(b.el.order) || a.i - b.i)
    .map((x) => x.el);
}

const UNITS: Record<string, string> = { GRAMS: "g", KGS: "kg", MILLS: "ml", LITRES: "l", TEASPOON: "cdta", TABLESPOON: "cda", OUNCE: "oz", POUND: "lb" };

export function croutonIngredientLine(i: J): string {
  const name = oneLine(String((isObj(i.ingredient) ? i.ingredient.name : "") ?? ""));
  const q = isObj(i.quantity) ? i.quantity : {};
  const type = typeof q.quantityType === "string" ? q.quantityType : null;
  const a = num(q.amount);
  if (type === "RECIPE" || a === 0) return name;
  const b = num(q.secondaryAmount);
  const isRange = b > a;
  const qty = quantityText(a) + (isRange ? `-${quantityText(b)}` : "");
  const high = isRange ? b : a;
  const unit = type === "CUP" ? (high > 1 ? "tazas" : "taza") : type ? (UNITS[type] ?? "") : "";
  return [qty, unit, name].filter((x) => x.length > 0).join(" ");
}

const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** A `.crumb` (already parsed JSON) → recipe. Throws if it does not look like a recipe. */
export function croutonRecipe(r: unknown): ArchiveRecipe {
  if (!isObj(r)) throw new Error("not_a_recipe");
  const title = oneLine(typeof r.name === "string" ? r.name : "");
  if (r.ingredients === undefined && r.steps === undefined && !title) throw new Error("not_a_recipe");
  const url = str(r.webLink);
  const tags = (Array.isArray(r.tags) ? r.tags : [])
    .filter(isObj)
    .map((t) => ({ name: oneLine(typeof t.name === "string" ? t.name : ""), color: tagColor(typeof t.color === "string" ? t.color : null) }))
    .filter((t) => t.name.length > 0);
  const steps = ordered(r.steps)
    .map((s) => {
      const text = oneLine(typeof s.step === "string" ? s.step : "");
      return text ? (s.isSection === true ? "# " : "") + text : null;
    })
    .filter((s): s is string => s !== null);
  const b64 = (Array.isArray(r.images) ? r.images : []).filter((x): x is string => typeof x === "string" && x.length > 0);
  if (typeof r.sourceImage === "string" && r.sourceImage.length) b64.push(r.sourceImage);
  const images = b64.flatMap((x) => {
    try {
      return [base64ToBytes(x)];
    } catch {
      return [];
    }
  });
  const uuid = typeof r.uuid === "string" && UUID_RE.test(r.uuid) ? r.uuid.toLowerCase() : null;
  return {
    format: "crouton",
    id: uuid,
    title,
    summary: "",
    servings: int(r.serves),
    prepMinutes: int(r.duration),
    cookMinutes: int(r.cookingDuration),
    sourceURL: url,
    sourceName: str(r.sourceName) ?? (url ? hostOf(url) : null),
    notes: str(r.notes) ?? "",
    nutrition: str(r.neutritionalInfo) ?? "",
    isFavorite: false,
    rating: 0,
    // `dateCreated` is optional: some exports include it
    createdAt: typeof r.dateCreated === "string" && !Number.isNaN(Date.parse(r.dateCreated)) ? Date.parse(r.dateCreated) : null,
    tags,
    folders: [],
    ingredientsText: ordered(r.ingredients).map(croutonIngredientLine).filter((l) => l.length > 0).join("\n"),
    stepsText: steps.join("\n"),
    images,
  };
}
