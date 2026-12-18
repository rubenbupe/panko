import { expect, test } from "bun:test";
import { inflateRawSync } from "node:zlib";
import { crc32, pankoArchiveName, readPankoFile, writePankoArchive, zipEntries } from "../src/importers/index";

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5]);
const hash = "a".repeat(64);

test("crc32", () => {
  expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
});

test(".panko archive round trip", async () => {
  const doc = { format: "panko.export", version: 1, exportedAt: 1, spaceName: "x", records: { recipe: [{ id: "r1", title: "Tortilla" }] } };
  const zip = await writePankoArchive(doc, new Map([[hash, jpeg]]), "test", new Date(2026, 11, 8));
  expect(Array.from(zip.subarray(0, 4))).toEqual([0x50, 0x4b, 3, 4]);
  expect(zipEntries(zip).map((e) => e.name)).toEqual(["manifest.json", "panko.json", `photos/${hash}.jpg`]);
  const file = await readPankoFile(zip);
  expect(file.archive).toBe(true);
  expect(file.document).toEqual(doc);
  expect(Array.from(file.photos.get(hash)!)).toEqual(Array.from(jpeg));
  // standard inflate reads the deflated entries
  const doc0 = zipEntries(zip).find((e) => e.name === "panko.json")!;
  if (doc0.method === 8) {
    const start = doc0.offset + 30 + zip[doc0.offset + 26]! + (zip[doc0.offset + 27]! << 8);
    expect(JSON.parse(inflateRawSync(zip.subarray(start, start + doc0.compressedSize)).toString())).toEqual(doc);
  }
  expect(pankoArchiveName(new Date(2026, 0, 5))).toBe("panko-2026-01-05.panko");
});

test(".panko plain document (single recipe)", async () => {
  const file = await readPankoFile(new TextEncoder().encode('﻿{"format":"panko.recipe","recipe":{"title":"x"}}'));
  expect(file.archive).toBe(false);
  expect((file.document as { format: string }).format).toBe("panko.recipe");
  await expect(readPankoFile(new TextEncoder().encode("nope"))).rejects.toThrow("invalid_document");
});
