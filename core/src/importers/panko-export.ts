/**
 * `panko.export` v1 document (docs/PANKO-FORMAT.md, shared/schema/panko-export.schema.json): what goes in `panko.json`
 * inside a `.panko` library archive. Every platform must write and read exactly this shape; the conformance vector
 * is shared/vectors/panko-export.json.
 */
import { RECORD_INFO, type RecordType } from "../schema/records";

/** Record types in an export, in document order (feedItemState is per user and never exported). */
export const PANKO_EXPORT_TYPES = ["recipe", "collection", "tag", "mealPlanEntry", "shoppingItem", "feed", "cookLog", "mealSection"] as const satisfies readonly RecordType[];
export type PankoExportType = (typeof PANKO_EXPORT_TYPES)[number];

export const PANKO_EXPORT_FORMAT = "panko.export";
export const PANKO_EXPORT_VERSION = 1;

export type PankoExportRecord = { id: string } & Record<string, unknown>;

export interface PankoExportDocument {
  format: typeof PANKO_EXPORT_FORMAT;
  version: typeof PANKO_EXPORT_VERSION;
  exportedAt: number;
  spaceName: string;
  records: Record<PankoExportType, PankoExportRecord[]>;
}

/** A record read from a document: its type, id and field values (everything but `id`). */
export interface PankoExportRow {
  type: PankoExportType;
  id: string;
  fields: Record<string, unknown>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Builds the document from live records (`{id, ...fields}`; any non-field keys such as `spaceId`, `meta`, `dirty`
 * or `updatedAt` are dropped: only the fields of the record schema are kept). Deleted records are skipped.
 */
export function buildPankoExport(input: {
  records: Partial<Record<PankoExportType, readonly Record<string, unknown>[]>>;
  spaceName: string;
  exportedAt: number;
}): PankoExportDocument {
  const records = {} as Record<PankoExportType, PankoExportRecord[]>;
  for (const type of PANKO_EXPORT_TYPES) {
    const fields = RECORD_INFO[type].fields;
    records[type] = (input.records[type] ?? [])
      .filter((r) => r.deleted !== true && typeof r.id === "string")
      .map((r) => {
        const out: PankoExportRecord = { id: String(r.id).toLowerCase() };
        for (const f of fields) if (f in r) out[f] = f === "deleted" ? false : r[f];
        return out;
      });
  }
  return { format: PANKO_EXPORT_FORMAT, version: PANKO_EXPORT_VERSION, exportedAt: input.exportedAt, spaceName: input.spaceName, records };
}

/** True if `doc` is a `panko.export` v1 document (by its header; the records are checked by `readPankoExport`). */
export function isPankoExport(doc: unknown): doc is PankoExportDocument {
  const d = doc as Partial<PankoExportDocument> | null;
  return !!d && typeof d === "object" && d.format === PANKO_EXPORT_FORMAT && d.version === PANKO_EXPORT_VERSION && !!d.records && typeof d.records === "object";
}

/**
 * Reads the records of a document: known types only, lowercase UUID ids, first occurrence of each id; unknown
 * fields are dropped and `deleted` is forced to false. Throws `invalid_document` if it isn't a `panko.export` v1 document.
 */
export function readPankoExport(doc: unknown): PankoExportRow[] {
  if (!isPankoExport(doc)) throw new Error("invalid_document");
  const rows: PankoExportRow[] = [];
  for (const type of PANKO_EXPORT_TYPES) {
    const list = (doc.records as Record<string, unknown>)[type];
    if (!Array.isArray(list)) continue;
    const fields = RECORD_INFO[type].fields;
    const seen = new Set<string>();
    for (const r of list as Record<string, unknown>[]) {
      const id = typeof r?.id === "string" ? r.id.toLowerCase() : "";
      if (!UUID.test(id) || seen.has(id)) continue;
      seen.add(id);
      const out: Record<string, unknown> = {};
      for (const f of fields) if (f in r) out[f] = r[f];
      out.deleted = false;
      rows.push({ type, id, fields: out });
    }
  }
  return rows;
}
