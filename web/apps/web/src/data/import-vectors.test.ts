/**
 * Runs what the "Import from another app" worker executes (`@panko/core/importers`) against the
 * shared/vectors vectors (docs/IMPORTERS.md §3–§9). PANKO_SHARED is set by docker compose (`run --rm test`).
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ImportDeduper, archiveImages, detectFormat, importArchive } from "@panko/core/importers";

const SHARED = process.env.PANKO_SHARED ?? join(import.meta.dir, "../../../../../shared");
const VECTORS = join(SHARED, "vectors");
const vector = (name: string) => JSON.parse(readFileSync(join(VECTORS, name), "utf8"));
const bytesOf = (rel: string) => new Uint8Array(readFileSync(join(VECTORS, rel)));
const baseName = (p: string) => p.slice(p.lastIndexOf("/") + 1);

test("import-detect.json", () => {
	for (const c of vector("import-detect.json").cases) expect([c.fileName, detectFormat(c.fileName, bytesOf(c.file))]).toEqual([c.fileName, c.expect]);
});

test("import-common.json#dedupe", () => {
	for (const c of vector("import-common.json").dedupe) {
		const d = new ImportDeduper(c.existing);
		expect([c.name, c.incoming.map((i: { id: string; title: string; sourceURL: string | null }) => d.decide(i))]).toEqual([c.name, c.expect]);
	}
});

for (const file of ["paprika.json", "mela.json", "recipekeeper.json", "schemaorg-archive.json", "mealie.json"]) {
	describe(file, () => {
		for (const c of vector(file).cases) {
			test(c.name, async () => {
				const name = baseName(c.file);
				const recipes: Record<string, unknown>[] = [];
				const errors: string[] = [];
				for await (const it of importArchive(name, bytesOf(c.file))) {
					if (!it.recipe) {
						errors.push(it.entry);
						continue;
					}
					const { format: _f, images: _i, ...rest } = it.recipe;
					recipes.push({ ...rest, photoCount: archiveImages(it.recipe).length });
				}
				expect(errors.sort()).toEqual([...c.expected.errors].sort());
				expect(recipes.length).toBe(c.expected.recipes.length);
				for (const want of c.expected.recipes) expect(recipes.find((r) => r.id === want.id) ?? null).toEqual(want);
			});
		}
	});
}
