import { cleanOcrLines, ocrLanguages } from "./ocrText";

/** Set by ocr-plugin.ts: where tesseract.js is self-hosted (null if it isn't in this build) and the shipped languages. */
declare const __PANKO_TESSERACT_DIR__: string | null;
declare const __PANKO_TESSERACT_LANGS__: string[];

const dir = () => (typeof __PANKO_TESSERACT_DIR__ === "string" ? __PANKO_TESSERACT_DIR__ : null);
const shipped = () => (typeof __PANKO_TESSERACT_LANGS__ === "object" ? __PANKO_TESSERACT_LANGS__ : []);

/** This build can read text from photos on the device (without an account or AI, and offline after the first use). */
export const ocrAvailable = () => !!dir() && shipped().length > 0;

export class OcrError extends Error {}

/**
 * On-device OCR of photos (tesseract.js), as Android's ML Kit path: recognized text → [cleanOcrLines]; the caller
 * hands it to the text recipe parser. The library is a lazy chunk and its worker, WASM core and language data (only
 * `uiLang` + English) come from this origin the first time; the service worker keeps them for offline use.
 */
export async function recognizePhotos(files: readonly File[], uiLang: string, signal: AbortSignal): Promise<string> {
	const base = dir();
	const langs = ocrLanguages(uiLang, shipped());
	if (!base || !langs.length) throw new OcrError("unavailable");
	const url = (p: string) => new URL(base + p, document.baseURI).href;
	// the ESM build: the package's main entry is CommonJS
	const { createWorker } = (await import("tesseract.js/dist/tesseract.esm.min.js")).default;
	if (signal.aborted) throw new DOMException("aborted", "AbortError");
	const worker = await createWorker(langs, 1 /* LSTM only: the cores shipped */, {
		workerPath: url("worker.min.js"),
		workerBlobURL: false,
		corePath: url("core"),
		langPath: url("lang"),
		gzip: true,
		// the service worker already caches the language files: no second copy in IndexedDB
		cacheMethod: "none",
	});
	const stop = () => void worker.terminate();
	signal.addEventListener("abort", stop, { once: true });
	try {
		const pages: string[] = [];
		for (const f of files) {
			const { data } = await worker.recognize(f);
			pages.push(cleanOcrLines(data.text.split("\n")));
		}
		return pages.filter(Boolean).join("\n\n");
	} finally {
		signal.removeEventListener("abort", stop);
		if (!signal.aborted) stop();
	}
}
