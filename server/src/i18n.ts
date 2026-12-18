/**
 * Language of human-facing texts (docs/I18N.md §3): response `error.message`, import job errors
 * and emails. The UI languages of shared/data/languages.json (`es`, the default, and `en`). Codes (`error.code`)
 * never change.
 *
 * Per-request choice: `Accept-Language` (the first supported language by q order) → the session's `users.locale` → es.
 */
import { DEFAULT_LANGUAGE, FALLBACK_LANGUAGE, UI_LANGUAGES, uiLanguageOf } from "@panko/core/domain";
import { readFileSync } from "node:fs";
import es from "./locales/es.json";

/** A UI language of shared/data/languages.json (`es`, `pt-BR`…); each has src/locales/<lang>.json. */
export type Lang = string;
const isLang = (l: string | null | undefined): l is Lang => !!l && (UI_LANGUAGES as string[]).includes(l);
export const LANGS: Lang[] = UI_LANGUAGES.filter(isLang);
export const DEFAULT_LANG: Lang = DEFAULT_LANGUAGE as Lang;
const FALLBACK_LANG: Lang = FALLBACK_LANGUAGE as Lang;

/** whether a tag's language has a UI language (`es-MX`, `pt-AO`: yes; `ja`: no) */
const supports = (tag: string) => LANGS.some((l) => l.split("-")[0] === tag.trim().toLowerCase().split(/[-_]/)[0]);

/** language of a BCP 47 locale (`es-MX` → es, `pt-BR` → pt-BR; an unsupported language → en); null/empty → null */
export function langOfLocale(tag: string | null | undefined): Lang | null {
  if (!tag || !tag.trim()) return null;
  return uiLanguageOf(tag) ?? FALLBACK_LANG;
}

/** the first supported language of an Accept-Language header (`en-GB,en;q=0.9,es;q=0.8` → en); null if none */
export function parseAcceptLanguage(header: string | null | undefined): Lang | null {
  if (!header) return null;
  const ranges = header
    .split(",")
    .map((part, i) => {
      const [tag, ...params] = part.trim().split(";");
      const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
      const qv = q ? Number(q.slice(2)) : 1;
      return { tag: (tag ?? "").trim().toLowerCase(), q: Number.isFinite(qv) ? qv : 0, i };
    })
    .filter((r) => r.tag && r.q > 0)
    .sort((a, b) => b.q - a.q || a.i - b.i);
  // a supported language of the header (`pt-BR` → pt-BR, `pt-AO` → pt-PT, `fr-CA` → fr); unsupported ones are skipped
  for (const r of ranges) {
    const lang = uiLanguageOf(r.tag);
    if (lang && isLang(lang) && supports(r.tag)) return lang;
  }
  return null;
}

/** the first supported tag of Accept-Language as is (`en-GB`), to store it as `users.locale` on sign-up */
export function acceptLanguageTag(header: string | null | undefined): string | null {
  const lang = parseAcceptLanguage(header);
  if (!lang || !header) return null;
  const tag = header
    .split(",")
    .map((p) => (p.split(";")[0] ?? "").trim())
    .find((t) => supports(t) && uiLanguageOf(t) === lang);
  return tag && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/.test(tag) && tag.length <= 35 ? tag : null;
}

/** Accept-Language → profile language → Spanish */
export function resolveLang(acceptLanguage: string | null | undefined, userLocale?: string | null): Lang {
  return parseAcceptLanguage(acceptLanguage) ?? langOfLocale(userLocale) ?? DEFAULT_LANG;
}

type P = Record<string, string | number>;

/* ------------------------------------------------------------------ catalogs: src/locales/<lang>.json */

/**
 * One file per UI language (shared/data/languages.json), `es` is the source. Sections: `codes` (generic message per
 * error code), `jobErrors` (import job errors), `texts` (specific messages; `{param}` placeholders) and `mail`.
 * test/i18n.test.ts checks every language has the source's keys and placeholders.
 */
export type Catalog = typeof es;
/** Every UI language's catalog (src/locales/<lang>.json), read once at start-up; `es` is the source. */
export const CATALOGS: Record<string, Catalog> = Object.fromEntries(
  UI_LANGUAGES.map((lang) => [lang, lang === "es" ? es : (JSON.parse(readFileSync(new URL(`./locales/${lang}.json`, import.meta.url), "utf8")) as Catalog)]),
);

/** `{param}` → value; unknown placeholders are left as they are */
const fill = (text: string, p?: P) => (p ? text.replace(/\{(\w+)\}/g, (m, k: string) => (p[k] === undefined ? m : String(p[k]))) : text);
const catalog = (lang: Lang): Catalog => CATALOGS[lang] ?? CATALOGS[FALLBACK_LANG]!;

export type TextKey = keyof Catalog["texts"];

/** a text in `lang` (shorthand for `renderMsg(lang, msg(key, params))`) */
export const t = (lang: Lang, key: TextKey, params?: P): string => renderMsg(lang, { key, params });

/** a user's language from their profile locale (no request at hand: background jobs) */
export const userLang = (locale: string | null | undefined): Lang => langOfLocale(locale) ?? DEFAULT_LANG;

/** a language-pending text: rendered when responding (`HttpError` carries it) */
export interface Msg {
  key: TextKey;
  params?: P;
}
export const msg = (key: TextKey, params?: P): Msg => ({ key, params });

export function renderMsg(lang: Lang, m: Msg): string {
  return fill(catalog(lang).texts[m.key] ?? CATALOGS[FALLBACK_LANG]!.texts[m.key], m.params);
}

export function codeMessage(lang: Lang, code: string): string | undefined {
  return (catalog(lang).codes as Record<string, string>)[code] ?? (CATALOGS[FALLBACK_LANG]!.codes as Record<string, string>)[code];
}

/* ------------------------------------------------------------------ import job errors */

/** message of a failed job, in its `locale`'s language; `detail` (technical) goes in parentheses */
export function jobErrorMessage(lang: Lang, key: string, detail?: string | null): string {
  const base = (catalog(lang).jobErrors as Record<string, string>)[key] ?? (CATALOGS[FALLBACK_LANG]!.jobErrors as Record<string, string>)[key] ?? codeMessage(lang, key) ?? key;
  return detail ? `${base} (${detail})` : base;
}

/* ------------------------------------------------------------------ emails */

export const mailTemplates = {
  verify: (lang: Lang, name: string, url: string) => {
    const m = catalog(lang).mail;
    return { subject: m.verifySubject, text: fill(m.verifyText, { name, url }) };
  },
  reset: (lang: Lang, name: string, url: string) => {
    const m = catalog(lang).mail;
    return { subject: m.resetSubject, text: fill(m.resetText, { name, url }) };
  },
};
