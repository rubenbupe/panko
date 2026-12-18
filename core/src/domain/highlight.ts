/** Step highlighting (ingredients, durations, temperatures) and tabular view. Port of PankoKit. */
import { isSectionLine, parseIngredient, sectionTitle } from "./ingredient";
import { detectTemperatures, timerMatches } from "./time";
import { fold, words } from "./text";
import { alternation, containsKeyword, guessLanguage, keywordWords, mergedLexicon, morphologyLanguages, type KeywordWords } from "./lexicon";

const len = (s: string) => [...s].length;

/**
 * Approximate singular with the stem rules of the base languages and the recipe's (`keywordWords`):
 * "tomates"/"tomate" → "tomat", "limones"/"limón" → "limon".
 */
export function stem(word: string, kw: KeywordWords = keywordWords(null)): string {
  let w = word;
  for (const rule of kw.stemRules) {
    if (len(w) >= rule.minLength && w.endsWith(rule.suffix)) w = w.slice(0, -rule.suffix.length);
  }
  return w;
}

const clauseRes = new Map<KeywordWords, RegExp>();

/** Keywords of an ingredient name (without clarifications, units or stop words), with a recipe language's words. */
export function ingredientKeywords(line: string, kw: KeywordWords = keywordWords(null)): string[] {
  const p = parseIngredient(line);
  if (p.isSection || p.name.length === 0) return [];
  let core = p.name.replace(/\([^)]*\)?/g, " ");
  const comma = core.search(/[,;]/);
  if (comma >= 0) core = core.slice(0, comma);
  let clauseRe = clauseRes.get(kw);
  if (!clauseRe) clauseRes.set(kw, (clauseRe = new RegExp(String.raw`(?<![\p{L}\p{N}_])(?:${alternation(kw.clauseWords)})(?![\p{L}\p{N}_])`, "iu")));
  const para = core.search(clauseRe);
  if (para >= 0) core = core.slice(0, para);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of words(core)) {
    if (len(w) < 3 || kw.ignoredWords.has(w) || /^\p{N}+$/u.test(w)) continue;
    const s = stem(w, kw);
    if (!seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  }
  return out;
}

/**
 * Language context of a recipe text (step and ingredient lines): the guessed language (`guessLanguage`), its keyword
 * words (with the base languages', `keywordWords`) and, if its lexicon glues words (de, nl, eu…), the language whose
 * compound/inflection rules apply (null: exact word matches only).
 */
function recipeContext(texts: string[]): { kw: KeywordWords; morph: string | null } {
  const lang = guessLanguage(texts.flatMap((t) => words(t)));
  return { kw: keywordWords(lang), morph: lang && morphologyLanguages().includes(lang) ? lang : null };
}

/** A step word (folded, and its stem) matches an ingredient keyword: equal stems, or one contains the other as a compound part / inflected form. */
function keywordMatches(folded: string, stemmed: string, keyword: string, lang: string | null): boolean {
  if (stemmed === keyword) return true;
  return lang !== null && (containsKeyword(folded, keyword, lang) || containsKeyword(keyword, stemmed, lang));
}

/** Indexes (in `lines`) of the ingredients mentioned in the step. */
export function mentionedIngredients(step: string, lines: string[]): number[] {
  const { kw, morph: lang } = recipeContext([step, ...lines]);
  const stepWords = words(step).map((w) => ({ folded: w, stemmed: stem(w, kw) }));
  const exact = new Set(stepWords.map((w) => w.stemmed));
  const out: number[] = [];
  lines.forEach((line, i) => {
    const keys = ingredientKeywords(line, kw);
    if (keys.some((k) => exact.has(k)) || (lang && keys.some((k) => stepWords.some((w) => len(w.folded) >= 3 && !kw.ignoredWords.has(w.folded) && keywordMatches(w.folded, w.stemmed, k, lang))))) out.push(i);
  });
  return out;
}

export type StepHighlightKind =
  | { type: "ingredient"; index: number }
  | { type: "duration"; seconds: number }
  | { type: "temperature" };

export interface StepHighlight {
  start: number;
  end: number;
  kind: StepHighlightKind;
}

const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }) => a.start < b.end && b.start < a.end;

function isJoinable(gap: string, kw: KeywordWords): boolean {
  const ws = words(gap);
  const onlySpacesOrLetters = [...gap].every((c) => c === " " || /\p{L}/u.test(c));
  return onlySpacesOrLetters && ws.length <= 1 && ws.every((w) => kw.stopwords.has(w));
}

/** "Smart highlights" of a step: temperatures, durations and ingredients (fixture highlights.json). */
export function highlightStep(step: string, ingredientLines: string[]): StepHighlight[] {
  const result: StepHighlight[] = [];
  for (const t of detectTemperatures(step)) result.push({ start: t.start, end: t.end, kind: { type: "temperature" } });
  for (const d of timerMatches(step)) {
    if (!result.some((r) => overlaps(r, d))) result.push({ start: d.start, end: d.end, kind: { type: "duration", seconds: d.seconds } });
  }
  const { kw, morph: lang } = recipeContext([step, ...ingredientLines]);
  const keys = ingredientLines
    .map((line, index) => ({ index, words: ingredientKeywords(line, kw) }))
    .filter((k) => k.words.length > 0);
  const hits: StepHighlight[] = [];
  for (const m of step.matchAll(/[\p{L}\p{N}]+/gu)) {
    const range = { start: m.index!, end: m.index! + m[0].length };
    if (result.some((r) => overlaps(r, range))) continue;
    const folded = fold(m[0]);
    if (len(folded) < 3 || kw.ignoredWords.has(folded)) continue;
    const s = stem(folded, kw);
    const match = keys.find((k) => k.words.includes(s)) ?? (lang ? keys.find((k) => k.words.some((kw) => keywordMatches(folded, s, kw, lang))) : undefined);
    if (match) hits.push({ ...range, kind: { type: "ingredient", index: match.index } });
  }
  const merged: StepHighlight[] = [];
  for (const hit of hits) {
    const last = merged[merged.length - 1];
    if (
      last &&
      last.kind.type === "ingredient" &&
      hit.kind.type === "ingredient" &&
      last.kind.index === hit.kind.index &&
      isJoinable(step.slice(last.end, hit.start), kw)
    ) {
      last.end = hit.end;
    } else merged.push({ ...hit });
  }
  result.push(...merged);
  return result.sort((a, b) => a.start - b.start);
}

// MARK: - Tabular view ("Cooking for Engineers")

export interface TabularStep {
  number: number;
  text: string;
  section: string | null;
  mentioned: number[];
}
export interface TabularRow {
  ingredient: number;
  step: number;
  leaderEnd: number;
}
export interface TabularBlock {
  step: number;
  /** Rows [from, to], inclusive (indexes in `rows`). */
  rows: [number, number];
  /** Columns [from, to], inclusive (1-based). */
  columns: [number, number];
}
export interface TabularRecipe {
  steps: TabularStep[];
  rows: TabularRow[];
  unused: number[];
  blocks: TabularBlock[];
  unanchoredSteps: number[];
  columnCount: number;
}

type Child = { k: "i"; n: number } | { k: "s"; n: number };
const childKey = (c: Child) => `${c.k}${c.n}`;

function addsToPrevious(text: string): boolean {
  const verbs = mergedLexicon().addVerbs;
  return words(text).some((w) => verbs.has(w));
}

export function buildTabular(ingredients: string[], stepLines: string[]): TabularRecipe {
  const steps: TabularStep[] = [];
  let section: string | null = null;
  for (const line of stepLines) {
    if (isSectionLine(line)) {
      section = sectionTitle(line);
      continue;
    }
    steps.push({ number: steps.length + 1, text: line, section, mentioned: mentionedIngredients(line, ingredients) });
  }
  const children: Child[][] = steps.map(() => []);
  const stepParent: (number | null)[] = steps.map(() => null);
  const ingredientParent = new Map<number, number>();
  const unanchored: number[] = [];
  let lastAnchored: number | null = null;
  const root = (s: number) => {
    let x = s;
    while (stepParent[x] != null) x = stepParent[x]!;
    return x;
  };

  steps.forEach((step, i) => {
    const kids: Child[] = [];
    const seen = new Set<string>();
    for (const ing of step.mentioned) {
      let child: Child;
      const owner = ingredientParent.get(ing);
      if (owner !== undefined) child = { k: "s", n: root(owner) };
      else {
        child = { k: "i", n: ing };
        ingredientParent.set(ing, i);
      }
      if (!seen.has(childKey(child))) {
        seen.add(childKey(child));
        kids.push(child);
      }
    }
    const joinsPrevious = kids.length === 0 || (addsToPrevious(step.text) && !kids.some((c) => c.k === "s"));
    if (joinsPrevious && lastAnchored !== null && !kids.some((c) => c.k === "s" && c.n === root(lastAnchored!))) {
      kids.unshift({ k: "s", n: root(lastAnchored) });
    }
    if (kids.length === 0) {
      unanchored.push(i);
      return;
    }
    for (const c of kids) if (c.k === "s") stepParent[c.n] = i;
    children[i] = kids;
    lastAnchored = i;
  });

  const height = steps.map(() => 0);
  const minStep = steps.map((_, i) => i);
  steps.forEach((_, i) => {
    if (children[i]!.length === 0) return;
    let h = 1;
    for (const c of children[i]!) {
      if (c.k !== "s") continue;
      h = Math.max(h, height[c.n]! + 1);
      minStep[i] = Math.min(minStep[i]!, minStep[c.n]!);
    }
    height[i] = h;
  });
  const columnCount = height.length ? Math.max(...height) : 0;

  const sortKey = (c: Child): [number, number, number] => (c.k === "s" ? [0, minStep[c.n]!, c.n] : [1, c.n, 0]);
  const cmp = (a: [number, number, number], b: [number, number, number]) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

  const rows: TabularRow[] = [];
  const blocks: TabularBlock[] = [];
  const visit = (step: number) => {
    const first = rows.length;
    for (const c of [...children[step]!].sort((a, b) => cmp(sortKey(a), sortKey(b)))) {
      if (c.k === "s") visit(c.n);
      else rows.push({ ingredient: c.n, step, leaderEnd: height[step]! - 1 });
    }
    const parent = stepParent[step];
    const end = parent != null ? height[parent]! - 1 : columnCount;
    blocks.push({ step, rows: [first, rows.length - 1], columns: [height[step]!, Math.max(end, height[step]!)] });
  };
  const roots = steps.map((_, i) => i).filter((i) => children[i]!.length > 0 && stepParent[i] == null);
  roots.sort((a, b) => minStep[a]! - minStep[b]! || a - b).forEach(visit);
  blocks.sort((a, b) => a.step - b.step);

  const unused = ingredients
    .map((_, i) => i)
    .filter((i) => !isSectionLine(ingredients[i]!) && ingredients[i]!.trim().length > 0 && !ingredientParent.has(i));
  return { steps, rows, unused, blocks, unanchoredSteps: unanchored, columnCount };
}

/** Short text of a step for the table cell. */
export function tabularSummary(text: string, maxLength = 60): string {
  const trimmed = text.trim();
  let sentence = trimmed;
  let more = false;
  const m = /[.!?;:](\s|$)/.exec(trimmed);
  if (m) {
    const after = trimmed.slice(m.index + m[0].length).trim();
    more = after.length > 0;
    sentence = more ? trimmed.slice(0, m.index) : trimmed;
  }
  if ([...sentence].length <= maxLength) return more ? sentence + "…" : sentence;
  const cut = [...sentence].slice(0, maxLength).join("");
  const sp = cut.lastIndexOf(" ");
  const base = sp >= 0 ? cut.slice(0, sp) : cut;
  return base.replace(/^[ ,;:]+|[ ,;:]+$/g, "") + "…";
}
