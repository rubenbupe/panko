/** Shared text utilities (equivalent to PankoKit's TextNormalizer / HTMLText). */

/** Lowercase and accent-free ("Champiñón" → "champinon"). */
export function fold(s: string): string {
  return s.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
}

/** Words (letters and digits) of `s`, already folded with `fold`. */
export function words(s: string): string[] {
  return fold(s)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 0);
}

export function isLetter(ch: string | undefined): boolean {
  return ch !== undefined && /\p{L}/u.test(ch);
}

/** Collapses any whitespace (line breaks included) into one space and trims. */
export function oneLine(s: string): string {
  return s.split(/\s+/u).filter(Boolean).join(" ");
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú",
  Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú",
  ntilde: "ñ", Ntilde: "Ñ", uuml: "ü", Uuml: "Ü", ccedil: "ç", iexcl: "¡", iquest: "¿",
  agrave: "à", egrave: "è", ograve: "ò", ecirc: "ê", ouml: "ö", auml: "ä",
  deg: "°", frac12: "½", frac14: "¼", frac34: "¾", rsquo: "’", lsquo: "‘",
  ldquo: "“", rdquo: "”", hellip: "…", ndash: "–", mdash: "—", times: "×", middot: "·",
};

/** Decodes named (PankoKit's list) and numeric HTML entities. */
export function decodeEntities(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+[0-9]*);/g, (m, entity: string) => {
    let code: number | null = null;
    if (entity.startsWith("#x") || entity.startsWith("#X")) code = parseInt(entity.slice(2), 16);
    else if (entity.startsWith("#")) code = parseInt(entity.slice(1), 10);
    if (code !== null) {
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return m;
      return String.fromCodePoint(code);
    }
    return NAMED_ENTITIES[entity] ?? m;
  });
}

/** Strips tags, decodes entities and collapses whitespace (HTMLText.clean). */
export function cleanHtml(s: string, keepNewlines = false): string {
  let text = s;
  if (keepNewlines) text = text.replace(/<br\s*\/?>|<\/p>|<\/li>/gi, "\n");
  text = text.replace(/<[^>]+>/g, " ");
  text = decodeEntities(text);
  text = text.replace(/\*\*(.+?)\*\*/g, "$1");
  const lines = text.split(/\r\n|\r|\n|\u2028|\u2029/).map((l) => l.replace(/[ \t ]+/g, " ").trim());
  return keepNewlines ? lines.join("\n") : lines.filter((l) => l.length > 0).join(" ");
}

/** Normalization for matching duplicates: no diacritics or symbols, collapsed whitespace, lowercase. */
export function normalizeTitle(s: string): string {
  const kept = s
    .normalize("NFD")
    .replace(/[^\p{L}\p{N}\s]/gu, "");
  return oneLine(kept).toLowerCase();
}
