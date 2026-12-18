/** ISO 8601 durations, timers and temperatures (SPEC.md; vectors durations.json, timers.json, temperatures.json). */
import { alternation, mergedLexicon, UNITS_DATA, type DurationUnit } from "./lexicon";
import { fold } from "./text";

const ISO_RE = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/;

/** `PT1H30M` → 90; null if not a valid duration. Seconds are truncated; capped at one year. */
export function parseMinutes(iso: string | null | undefined): number | null {
  if (iso == null) return null;
  const s = iso.trim().toUpperCase();
  const m = ISO_RE.exec(s);
  if (!m) return null;
  const groups = m.slice(1, 6);
  if (groups.every((g) => g === undefined)) return null;
  const n = (i: number) => (groups[i] === undefined ? 0 : Number(groups[i]));
  const total = n(0) * 7 * 24 * 60 + n(1) * 24 * 60 + n(2) * 60 + n(3) + n(4) / 60;
  return Math.floor(Math.min(total, 366 * 24 * 60));
}

/** 90 → `PT1H30M`; 0 → `PT0M` (canonical form). */
export function formatMinutes(minutes: number): string {
  const total = Math.max(0, Math.floor(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0 && m === 0) return "PT0M";
  return `PT${h ? `${h}H` : ""}${m ? `${m}M` : ""}`;
}

export function normalizeDuration(iso: string | null | undefined): string | null {
  const m = parseMinutes(iso);
  return m === null ? null : formatMinutes(m);
}

export interface DetectedDuration {
  seconds: number;
  start: number;
  end: number;
}

let timerRe: RegExp | null = null;
/** Duration word or symbol (case-insensitive) → seconds, for the units detected in steps. */
let stepDurationUnits: Map<string, number> | null = null;

function timerRegex(): RegExp {
  if (!timerRe) {
    const lex = mergedLexicon();
    stepDurationUnits = new Map();
    for (const [word, unit] of lex.durationWords) {
      const info = UNITS_DATA.durations[unit];
      if (info.inSteps) stepDurationUnits.set(word, info.seconds);
    }
    for (const unit of Object.keys(UNITS_DATA.durations) as DurationUnit[]) {
      const info = UNITS_DATA.durations[unit];
      if (info.inSteps) for (const s of info.stepSymbols) stepDurationUnits.set(s.toLowerCase(), info.seconds);
    }
    // number, optional range ("1-2", "1 a 2", "1 to 2") and a word; the word must be a duration (checked after).
    timerRe = new RegExp(
      String.raw`(\d+(?:[.,]\d+)?)(?:\s*(?:-|–|${alternation(lex.rangeWords)})\s*(\d+(?:[.,]\d+)?))?\s*(\p{L}+)(?![\p{L}\p{N}_])`,
      "giu",
    );
  }
  return timerRe;
}

/** Durations in a step's text with their position. */
export function timerMatches(step: string): DetectedDuration[] {
  const out: DetectedDuration[] = [];
  const re = timerRegex();
  for (const m of step.matchAll(re)) {
    const mult = stepDurationUnits!.get(fold(m[3]!));
    if (mult === undefined) continue;
    const value = Number((m[2] ?? m[1]!).replace(",", "."));
    const total = value * mult;
    if (!Number.isFinite(total) || total > 7 * 24 * 3600) continue;
    const seconds = Math.trunc(total);
    if (seconds <= 0) continue;
    out.push({ seconds, start: m.index!, end: m.index! + m[0].length });
  }
  return out;
}

/** Seconds of each timer mentioned in a step. */
export function detectTimers(step: string): number[] {
  return timerMatches(step).map((m) => m.seconds);
}

export function timerLabel(seconds: number): string {
  const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), s = seconds % 60;
  if (h > 0) return m > 0 ? `${h} h ${m} min` : `${h} h`;
  if (m > 0) return s > 0 ? `${m} min ${s} s` : `${m} min`;
  return `${s} s`;
}

export function timerClock(seconds: number): string {
  const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), s = seconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export interface DetectedTemperature {
  value: number;
  unit: "C" | "F";
  match: string;
  start: number;
  end: number;
}

// 180 ºC · 200°C · 350 °F · 425 F (whole word) · 220 grados (a temperature word of a lexicon = °C)
const TEMP_RE = /(?<![\d.,])(\d+(?:[.,]\d+)?)\s?(?:[º°]\s?([CFcf])(?![\p{L}\p{N}_])|([CF])(?![\p{L}\p{N}_])|(\p{L}+)(?![\p{L}\p{N}_]))/gu;

/** Temperatures in a step's text (SPEC.md "Temperatures"). */
export function detectTemperatures(text: string): DetectedTemperature[] {
  const out: DetectedTemperature[] = [];
  const words = mergedLexicon().temperatureWords;
  for (const m of text.matchAll(TEMP_RE)) {
    if (m[4] !== undefined && !words.has(fold(m[4]))) continue;
    const value = Number(m[1]!.replace(",", "."));
    if (!Number.isFinite(value)) continue;
    const u = (m[2] ?? m[3] ?? "C").toUpperCase() as "C" | "F";
    out.push({ value, unit: u, match: m[0], start: m.index!, end: m.index! + m[0].length });
  }
  return out;
}
