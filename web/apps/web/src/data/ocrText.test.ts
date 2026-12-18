import { expect, test } from "bun:test";
import { cleanOcrLines, ocrLanguages } from "./ocrText";

const ALL = ["cat", "deu", "eng", "eus", "fra", "glg", "ita", "nld", "por", "spa"];

test("languages: the app's, then English, only shipped ones", () => {
	expect(ocrLanguages("es", ALL)).toEqual(["spa", "eng"]);
	expect(ocrLanguages("pt-BR", ALL)).toEqual(["por", "eng"]);
	expect(ocrLanguages("en", ALL)).toEqual(["eng"]);
	expect(ocrLanguages("xx", ALL)).toEqual(["eng"]);
	expect(ocrLanguages("fr", ["eng"])).toEqual(["eng"]);
});

test("joins wrapped sentences and hyphenated words", () => {
	expect(cleanOcrLines(["Calentar el aceite en una sartén", "grande a fuego medio.", "Añadir después la cebo-", "lla picada."])).toBe(
		"Calentar el aceite en una sartén grande a fuego medio.\nAñadir después la cebolla picada.",
	);
});

test("keeps short ingredients on their own line", () => {
	expect(cleanOcrLines(["200 g de harina", "sal", "pimienta"])).toBe("200 g de harina\nsal\npimienta");
});

test("collapses blank runs and trims", () => {
	expect(cleanOcrLines(["", "  Tortilla  ", "", "", "", "Ingredientes:", "  ", "4 huevos", ""])).toBe("Tortilla\n\nIngredientes:\n\n4 huevos");
});

test("does not join after a sentence end or a heading", () => {
	expect(cleanOcrLines(["Ingredientes para cuatro personas:", "huevos y patatas"])).toBe("Ingredientes para cuatro personas:\nhuevos y patatas");
});
