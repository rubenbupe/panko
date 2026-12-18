import Ajv2020, { type Options } from "ajv/dist/2020";

export const SCHEMA_BASE = "https://panko.local/schema/v1/";

/** ajv strict-mode warnings (must stay empty: AR / PLAN A0). */
export const ajvWarnings: string[] = [];

/**
 * ajv instance in **strict mode** (draft 2020-12) with the custom `x-panko-writer` keyword.
 * For compiling at runtime (server, tests). In the browser use the precompiled validators.
 */
export function createAjv(extra: Options = {}): Ajv2020 {
  const ajv = new Ajv2020({
    strict: true,
    allErrors: true,
    allowUnionTypes: true,
    logger: {
      log: () => {},
      warn: (...args: unknown[]) => void ajvWarnings.push(args.map(String).join(" ")),
      error: (...args: unknown[]) => void ajvWarnings.push(args.map(String).join(" ")),
    },
    ...extra,
  });
  ajv.addKeyword({ keyword: "x-panko-writer", schemaType: "string" });
  return ajv;
}
