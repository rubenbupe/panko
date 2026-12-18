# Panko docs

Each topic has one home; the others link to it. Code comments cite sections as "AR §x" (ARCHITECTURE.md),
SPEC "Heading", "IMPORTERS §x" and "I18N §x"; keep those numbers and headings stable.

| Doc | Source of truth for | Read it when |
|---|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) ("AR") | The system: decisions (incl. the user decisions, §1.1), accounts and spaces, records, sync (HLC, merge, protocol, blobs), REST API and error codes, SSE and push, server import (pipeline, AI, video, cache, quotas, SSRF), schema.org mapping, Discover, the `@panko/core` split, MCP (tools and OAuth; `server/test/mcp.test.ts` reads §12.3), security, env vars, legacy data migration, Docker, SQLite schema | You touch the server, sync, the API, MCP or anything shared between clients |
| [SPEC.md](SPEC.md) | Domain logic every client implements (parser, scaling, conversion, temperatures, timers, shopping, text import, on-device URL import, RSS/Atom parsing), the native apps' local data model and the UI structure | You touch recipe logic, `shared/fixtures/` or the native local model |
| [PANKO-FORMAT.md](PANKO-FORMAT.md) | The `.panko` file: layout, document, reading rules, implementations, conformance tests | You touch backup, export or import of `.panko` files |
| [IMPORTERS.md](IMPORTERS.md) | Importers for other apps' export files and schema.org files: rules, detection, helpers, per-format mappings, "open with" UI | You touch "Import from another app" |
| [I18N.md](I18N.md) | Languages, how the UI and server language are chosen, catalogs, the es → en glossary, text-detection lexicons, adding a language | You add or change user-facing text, server messages or emails, or detection words |
| [UNITS.md](UNITS.md) | Canonical units, conversion rules, duration units and number display | You touch unit parsing, conversion or quantity formatting |
| [RECIPE-PDF.md](RECIPE-PDF.md) | The shared recipe PDF / print layout | You touch PDF export or the web print sheet |
| [FEATURES.md](FEATURES.md) | What is shipped on iOS, Mac, Android and web, and the prioritized gaps | You plan work or ship a feature (update its row in the same change) |
| [PLAN.md](PLAN.md) | The build plan: streams and their acceptance criteria, contracts, dev `fake` mode and `seed-dev` (§1), dated status notes (§7.1) | You need a stream's acceptance criteria or a contract's history |

Elsewhere: JSON Schemas in [`shared/schema/`](../shared/schema/README.md), vectors in
[`shared/vectors/`](../shared/vectors/README.md), server development and deployment in [`server/README.md`](../server/README.md).
