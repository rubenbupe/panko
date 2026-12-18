/**
 * Pure glue for on-device photo OCR (data/ocr.ts): which tesseract languages to load and the cleanup of recognized
 * lines before the text recipe parser. Kept apart from the loader so it can be unit-tested.
 */

/** App UI language → tesseract language code. */
const TESSERACT: Record<string, string> = { es: "spa", en: "eng", ca: "cat", de: "deu", eu: "eus", fr: "fra", gl: "glg", it: "ita", nl: "nld", pt: "por" };

/** The languages to recognize: the app's language, then English; only those shipped (`available`). */
export function ocrLanguages(uiLang: string, available: readonly string[]): string[] {
	const own = TESSERACT[uiLang.split("-")[0]!.toLowerCase()];
	return [...new Set([own, "eng"])].filter((l): l is string => !!l && available.includes(l));
}

const isLower = (c: string) => c !== c.toUpperCase() && c === c.toLowerCase();
const words = (s: string) => s.split(" ").filter(Boolean).length;

/** The line continues the previous sentence (OCR breaks paragraphs at line wraps). */
export function isContinuation(line: string, previous: string): boolean {
	const first = line[0];
	if (!first || !isLower(first)) return false;
	const end = previous[previous.length - 1];
	if (!end || ".:!?".includes(end)) return false;
	// A short ingredient ("sal", "pimienta") on its own line isn't a continuation.
	const prevStartsWithQuantity = /^[\d\-•*·]/.test(previous);
	if (prevStartsWithQuantity && words(line) <= 3 && words(previous) <= 6) return false;
	return words(previous) >= 4;
}

/**
 * Cleanup of OCR lines before the text recipe parser, as Android's OcrTextCleaner / iOS OCRTextCleaner: joins lines
 * that continue the previous sentence (a trailing hyphen is a split word) and collapses runs of blank lines.
 */
export function cleanOcrLines(lines: readonly string[]): string {
	const out: string[] = [];
	for (const raw of lines) {
		const line = raw.trim();
		const last = out[out.length - 1];
		if (!line) {
			if (last) out.push("");
			continue;
		}
		if (last && isContinuation(line, last)) out[out.length - 1] = last.endsWith("-") ? last.slice(0, -1) + line : `${last} ${line}`;
		else out.push(line);
	}
	return out.join("\n").trim();
}
