/** Record type metadata derived from shared/schema/records (fields, defaults, required, server). */
import { schemas } from "./generated/schemas";

export const RECORD_TYPES = ["recipe", "collection", "tag", "mealPlanEntry", "shoppingItem", "feed", "feedItemState", "cookLog", "mealSection"] as const;
export type RecordType = (typeof RECORD_TYPES)[number];

export const RECORD_SCHEMA_FILE: Record<RecordType, string> = {
  recipe: "records/recipe.schema.json",
  collection: "records/collection.schema.json",
  tag: "records/tag.schema.json",
  mealPlanEntry: "records/meal-plan-entry.schema.json",
  shoppingItem: "records/shopping-item.schema.json",
  feed: "records/feed.schema.json",
  feedItemState: "records/feed-item-state.schema.json",
  cookLog: "records/cook-log.schema.json",
  mealSection: "records/meal-section.schema.json",
};

export interface RecordTypeInfo {
  type: RecordType;
  /** Every field (top-level properties). */
  fields: string[];
  required: string[];
  /** Default value of each field that has one. */
  defaults: Record<string, unknown>;
  /** Required without a default: must come in the first push. */
  requiredWithoutDefault: string[];
  /** Fields with x-panko-writer = server. */
  serverFields: string[];
}

type PropSchema = { default?: unknown; "x-panko-writer"?: string };

function info(type: RecordType): RecordTypeInfo {
  const schema = (schemas as Record<string, unknown>)[RECORD_SCHEMA_FILE[type]] as {
    properties: Record<string, PropSchema>;
    required: string[];
  };
  const fields = Object.keys(schema.properties);
  const defaults: Record<string, unknown> = {};
  const serverFields: string[] = [];
  for (const [k, p] of Object.entries(schema.properties)) {
    if ("default" in p) defaults[k] = p.default;
    if (p["x-panko-writer"] === "server") serverFields.push(k);
  }
  const required = [...schema.required];
  return {
    type,
    fields,
    required,
    defaults,
    requiredWithoutDefault: required.filter((f) => !(f in defaults)).sort(),
    serverFields,
  };
}

export const RECORD_INFO: Record<RecordType, RecordTypeInfo> = Object.fromEntries(RECORD_TYPES.map((t) => [t, info(t)])) as Record<
  RecordType,
  RecordTypeInfo
>;

export function isRecordType(t: unknown): t is RecordType {
  return typeof t === "string" && (RECORD_TYPES as readonly string[]).includes(t);
}

/** Deep copy of a JSON value (defaults are not shared between records). */
export function cloneJson<T>(v: T): T {
  return v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T);
}
