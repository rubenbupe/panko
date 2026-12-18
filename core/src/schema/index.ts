/**
 * @panko/core/schema — schemas, generated types and validators.
 * In the browser use `validators` (precompiled, no eval). On the server, `createAjv()` to compile at runtime.
 */
import * as validators from "./generated/validators.js";
import type { CompiledValidator } from "./generated/validators.js";
import { RECORD_SCHEMA_FILE, type RecordType } from "./records";

export { schemas } from "./generated/schemas";
export type * from "./generated/types/index";
export { createAjv, ajvWarnings, SCHEMA_BASE } from "./ajv";
export * from "./records";
export { toStrictSchema, bundleSchema } from "./strict";
export { validators };
export type { CompiledValidator };

export interface ValidationIssue {
  path: string;
  message: string;
  keyword: string;
}

export function issuesOf(v: CompiledValidator): ValidationIssue[] {
  return (v.errors ?? []).map((e) => ({ path: e.instancePath, message: e.message ?? e.keyword, keyword: e.keyword }));
}

const recordValidators: Record<RecordType, CompiledValidator> = {
  recipe: validators.recipe,
  collection: validators.collection,
  tag: validators.tag,
  mealPlanEntry: validators.mealPlanEntry,
  shoppingItem: validators.shoppingItem,
  feed: validators.feed,
  feedItemState: validators.feedItemState,
  cookLog: validators.cookLog,
  mealSection: validators.mealSection,
};

/** Validates the full state of a record. */
export function validateRecord(type: RecordType, value: unknown): { ok: true } | { ok: false; issues: ValidationIssue[] } {
  const v = recordValidators[type];
  return v(value) ? { ok: true } : { ok: false, issues: issuesOf(v) };
}

export { RECORD_SCHEMA_FILE };
