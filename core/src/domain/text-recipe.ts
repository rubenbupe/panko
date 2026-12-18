/**
 * Import from free text (SPEC.md "Import from text"; fixtures text-import.json and text-import-social.json). Port of
 * PankoKit's TextRecipeParser. Tolerates social media descriptions: headings with emojis, "¿…?", without a colon or in
 * capitals, emoji bullets, a list on the heading's line and hashtags. Headings and servings words come from every
 * lexicon (shared/data/lexicon/<lang>.json → textImport).
 */
import { alternation, mergedLexicon } from "./lexicon";
import { fold } from "./text";

export interface TextRecipe {
  title: string;
  summary: string;
  servings: number;
  ingredientsText: string;
  stepsText: string;
  notes: string;
}

type Block = "preamble" | "ingredients" | "steps" | "notes";

const BULLET_RE = /^[-•*·▪◦‣–—]+\s*/u;
/** Emojis and symbols at the start of the line (social media bullets: "🥔 1 kg de patatas", "✅ …"). */
const LEADING_SYMBOLS_RE = /^[^\p{L}\p{N}¿¡("'«[]+/u;
const TRAILING_SYMBOLS_RE = /[^\p{L}\p{N}).!?»"'\]]+$/u;
/** "Paso 1:", "Step 2.", "3)" — the word must be a lexicon step word (checked in `numberingLength`). */
const NUMBERING_RE = /^(?:(\p{L}+)\s*\d+\s*[:.)–-]?|\d+\s*[.):–-](?=\s|$))\s*/u;
const END = String.raw`(?![\p{L}\p{N}_])`;

interface Patterns {
  servings: RegExp[];
  headerServings: RegExp;
  headerServingsStrip: RegExp;
  headerQualifierStrip: RegExp;
}
let patterns: Patterns | null = null;

function regexes(): Patterns {
  if (patterns) return patterns;
  const lex = mergedLexicon();
  const nouns = alternation(lex.servingsNouns);
  const prefixes = alternation(lex.servingsPrefixes);
  const headerNouns = alternation([...lex.servingsNouns, ...lex.yieldNouns]);
  patterns = {
    servings: [new RegExp(String.raw`^(\d+)\s+(?:${nouns})${END}`, "iu"), new RegExp(String.raw`^(?:${prefixes})\s+(\d+)${END}`, "iu")],
    headerServings: new RegExp(String.raw`(?<![\p{L}\p{N}_])(?:(?:${prefixes}) )?(\d+)\s*(?:${headerNouns})?$`, "u"),
    headerServingsStrip: new RegExp(String.raw`\s*(?:(?:${prefixes}) )?\d+\s*(?:${headerNouns})?$`, "u"),
    headerQualifierStrip: new RegExp(String.raw`\s+(?:${alternation(lex.qualifierWords)})\s+.*$`, "u"),
  };
  return patterns;
}

interface Header {
  block: Exclude<Block, "preamble">;
  servings: number | null;
  inline: string | null;
}

/** Lowercase, no accents, emojis or symbols, collapsed spaces. */
function normalizedKey(s: string): string {
  return fold(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/**
 * Section headings with or without a colon, emojis or question marks: "✨ ¿Qué necesitamos?",
 * "INGREDIENTES (4 personas):", "Elaboración 👇" or "Ingredientes: 200 g de harina, 2 huevos".
 */
function header(line: string): Header | null {
  let head = line;
  let inline: string | null = null;
  const colon = line.indexOf(":");
  if (colon >= 0) {
    head = line.slice(0, colon);
    inline = line.slice(colon + 1).trim() || null;
  }
  const key = normalizedKey(head);
  if (!key || key.split(" ").length > 6) return null;
  const re = regexes();
  const m = re.headerServings.exec(key);
  const servings = m ? Number(m[1]) : null;
  const base = key.replace(re.headerServingsStrip, "").replace(re.headerQualifierStrip, "").trim();
  const lex = mergedLexicon();
  let block: Header["block"];
  if (lex.ingredientHeaders.has(base)) block = "ingredients";
  else if (lex.stepHeaders.has(base)) block = "steps";
  else if (lex.noteHeaders.has(base)) block = "notes";
  else return null;
  // A steps line that starts with "Receta:" followed by text is not a heading.
  if (inline !== null && lex.notInlineHeaders.has(base)) return null;
  return { block, servings, inline };
}

function isHashtagLine(line: string): boolean {
  const tokens = line.split(/\s+/u).filter(Boolean);
  return tokens.length > 0 && tokens.every((t) => t.startsWith("#") || t.startsWith("@"));
}

const strip = (re: RegExp, line: string) => line.replace(re, "").trim();

/** Title without emojis at the ends; an ALL-CAPS one becomes sentence case. */
function cleanTitle(line: string): string {
  let t = strip(TRAILING_SYMBOLS_RE, strip(LEADING_SYMBOLS_RE, line));
  if (!t) t = line;
  const letters = [...t].filter((c) => /\p{L}/u.test(c)).join("");
  if ([...letters].length > 3 && letters === letters.toUpperCase()) {
    const lower = t.toLowerCase();
    t = lower.charAt(0).toUpperCase() + lower.slice(1);
  }
  return t;
}

function servingsIn(line: string): number | null {
  const folded = fold(line);
  for (const re of regexes().servings) {
    const m = re.exec(folded);
    if (m) return Number(m[1]);
  }
  return null;
}

/** Length of a step's numbering prefix ("Paso 1: ", "2. "), 0 if there is none. */
function numberingLength(line: string): number {
  const m = NUMBERING_RE.exec(line);
  if (!m) return 0;
  if (m[1] !== undefined && !mergedLexicon().stepWords.has(fold(m[1]))) return 0;
  return m[0].length;
}

const cleanIngredient = (line: string) => strip(LEADING_SYMBOLS_RE, strip(BULLET_RE, line));
function cleanStep(line: string): string {
  const s = cleanIngredient(line);
  return s.slice(numberingLength(s)).trim();
}

export function parseTextRecipe(text: string): TextRecipe {
  const r: TextRecipe = { title: "", summary: "", servings: 0, ingredientsText: "", stepsText: "", notes: "" };
  const lines = text
    .split(/\r\n|\r|\n/)
    .map((l) => l.trim())
    .filter((l) => !isHashtagLine(l));
  const titleIndex = lines.findIndex((l) => l.length > 0);
  if (titleIndex < 0) return r;
  r.title = cleanTitle(lines[titleIndex]!);
  const rest = lines.slice(titleIndex + 1);
  const hasHeaders = rest.some((l) => header(l) !== null);
  let numberedSteps = false;
  let blankAfterStep = false;
  let block: Block = "preamble";
  const summary: string[] = [], ingredients: string[] = [], steps: string[] = [], notes: string[] = [];
  for (const line of rest) {
    const next = header(line);
    if (next) {
      block = next.block;
      if (r.servings === 0 && next.servings !== null) r.servings = next.servings;
      if (next.inline !== null) {
        // "Ingredientes: 200 g de harina, 2 huevos" on a single line.
        const items = next.block === "ingredients" && !next.inline.includes(".") ? next.inline.split(", ") : [next.inline];
        for (const item of items.map((i) => i.trim()).filter(Boolean)) {
          if (next.block === "ingredients") ingredients.push(cleanIngredient(item));
          else if (next.block === "steps") steps.push(cleanStep(item));
          else notes.push(item);
        }
      }
      continue;
    }
    if (!line) {
      if (block === "steps" && steps.length > 0) blankAfterStep = true;
      continue;
    }
    switch (block) {
      case "preamble": {
        const n = r.servings === 0 ? servingsIn(line) : null;
        if (n !== null) r.servings = n;
        else if (hasHeaders) summary.push(line);
        else {
          const c = cleanStep(line);
          if (c) steps.push(c);
        }
        break;
      }
      case "ingredients": {
        const c = cleanIngredient(line);
        if (c) ingredients.push(c);
        break;
      }
      case "steps": {
        const isNumbered = numberingLength(cleanIngredient(line)) > 0;
        if (numberedSteps && !isNumbered && blankAfterStep) {
          // Loose text after the numbered steps (sign-off, "¿Te atreves?"): goes to notes.
          block = "notes";
          notes.push(line);
          continue;
        }
        numberedSteps ||= isNumbered;
        blankAfterStep = false;
        const c = cleanStep(line);
        if (c) steps.push(c);
        break;
      }
      case "notes":
        notes.push(line);
    }
  }
  r.summary = summary.join(" ");
  r.ingredientsText = ingredients.join("\n");
  r.stepsText = steps.join("\n");
  r.notes = notes.join("\n");
  return r;
}

/** Does the text have ingredient and step sections? (text import without AI, AR §8.1). */
export function hasIngredientsAndSteps(r: TextRecipe): boolean {
  return r.ingredientsText.trim().length > 0 && r.stepsText.trim().length > 0;
}

/** OCR text cleanup: joins lines that continue the previous sentence. */
export function cleanOcrText(lines: string[]): string {
  const out: string[] = [];
  const isContinuation = (line: string, previous: string) => {
    const first = line[0];
    if (!first || first === first.toUpperCase() || !/\p{Ll}/u.test(first)) return false;
    const end = previous[previous.length - 1];
    if (!end || ".:!?".includes(end)) return false;
    const prevStartsWithQuantity = /^[0-9-•*·]/.test(previous);
    const lineIsShort = line.split(" ").filter(Boolean).length <= 3;
    if (prevStartsWithQuantity && lineIsShort && previous.split(" ").filter(Boolean).length <= 6) return false;
    return previous.split(" ").filter(Boolean).length >= 4;
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      if (out.length && out[out.length - 1] !== "") out.push("");
      continue;
    }
    const last = out[out.length - 1];
    if (last && isContinuation(line, last)) out[out.length - 1] = last.endsWith("-") ? last.slice(0, -1) + line : `${last} ${line}`;
    else out.push(line);
  }
  return out.join("\n").trim();
}
