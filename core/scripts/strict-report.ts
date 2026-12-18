// Report of ajv strict-mode warnings (without aborting on the first one). Usage: bun core/scripts/strict-report.ts
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { createAjv, ajvWarnings, SCHEMA_BASE } from "../src/schema/ajv";

const dir = resolve(import.meta.dir, "../../shared/schema");
const ajv = createAjv({ strict: "log" });
const all = [
  ...readdirSync(dir).filter((f) => f.endsWith(".json")),
  ...readdirSync(join(dir, "records")).map((f) => "records/" + f),
];
for (const f of all) ajv.addSchema(JSON.parse(readFileSync(join(dir, f), "utf8")));
for (const f of all) ajv.getSchema(SCHEMA_BASE + f);
for (const d of [
  "sync.schema.json#/$defs/request",
  "sync.schema.json#/$defs/response",
  "import-job.schema.json#/$defs/request",
  "import-job.schema.json#/$defs/job",
  "common.schema.json#/$defs/error",
])
  ajv.getSchema(SCHEMA_BASE + d);
console.log(ajvWarnings.length ? [...new Set(ajvWarnings)].join("\n") : "no warnings");
