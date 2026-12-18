/** Upload and import routes (AR §6.8). */
import { Hono } from "hono";
import { validators } from "@panko/core/schema";
import type { RouteModule } from "../app";
import { body, requireAuth, uuidParam, type AppEnv } from "../http";
import type { Services } from "../services";
import { HttpError } from "../util";
import { ARCHIVE_IMPORT_SCHEMA, type ArchiveImportRequest } from "./archives";
import { ImportService, type ImportRequest } from "./pipeline";
import { createExtractor, createTranscriber } from "./providers";
import { UPLOAD_RULES, Uploads, type UploadKind } from "./uploads";

const UPLOAD_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "contentType", "size"],
  properties: {
    kind: { enum: Object.keys(UPLOAD_RULES) },
    contentType: { type: "string", minLength: 3, maxLength: 100 },
    size: { type: "integer", minimum: 1 },
    filename: { type: ["string", "null"], maxLength: 300 },
  },
};

export function createImportService(s: Services, opts: ConstructorParameters<typeof ImportService>[4] = {}): ImportService {
  return new ImportService(s, new Uploads(s), createExtractor(s.config), createTranscriber(s.config), opts);
}

/** Import module. `svc` can be injected in tests (simulated fetch). */
export function importModule(svc?: ImportService): RouteModule {
  return (app, s) => {
    const imports = svc ?? createImportService(s);
    const uploads = imports.uploads;
    if (!s.config.disableTimers) {
      const t = setInterval(() => uploads.sweep().catch((e) => s.log.error("upload sweep", e)), 3_600_000);
      s.hooks.onClose.push(() => clearInterval(t));
    }
    const r = new Hono<AppEnv>();

    r.post("/uploads", requireAuth, async (c) => {
      const u = c.get("auth").user;
      s.limiter.hit(`uploads:${u.id}`, 300, 3_600_000);
      const b = await body<{ kind: UploadKind; contentType: string; size: number; filename?: string | null }>(c, UPLOAD_SCHEMA);
      return c.json(uploads.create(u.id, b), 201);
    });

    // Local mode: the server acts as the bucket. No session auth: the URL signature authorizes.
    r.put("/uploads/:id/data", async (c) => {
      if (uploads.mode !== "local") throw new HttpError(404, "not_found");
      const id = uuidParam(c.req.param("id"));
      const exp = Number(c.req.query("exp"));
      const sig = c.req.query("sig") ?? "";
      const bytes = new Uint8Array(await c.req.arrayBuffer());
      await uploads.putLocal(id, exp, sig, c.req.header("content-type") ?? null, bytes);
      return c.body(null, 200);
    });

    r.post("/uploads/:id/complete", requireAuth, async (c) => c.json(await uploads.complete(c.get("auth").user.id, uuidParam(c.req.param("id")))));

    r.post("/imports", requireAuth, async (c) => {
      const u = c.get("auth").user;
      s.limiter.hit(`imports:${u.id}`, 120, 3_600_000);
      const b = await body<ImportRequest>(c, validators.importRequest as never, 3_000_000);
      const idem = c.req.header("idempotency-key")?.slice(0, 200) ?? null;
      const res = await imports.create(u, b, idem);
      return c.json(res.job, res.status as 202);
    });

    r.get("/imports", requireAuth, (c) => {
      const status = c.req.query("status") === "all" ? "all" : "active";
      const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 50) || 50, 1), 200);
      return c.json(imports.list(c.get("auth").user, status, limit));
    });

    // Exports from other apps (Paprika, Mela, Mealie…): upload with `kind: "archive"` and launch here.
    r.post("/spaces/:id/archive-imports", requireAuth, async (c) => {
      const u = c.get("auth").user;
      s.limiter.hit(`archive-imports:${u.id}`, 20, 86_400_000);
      const spaceId = uuidParam(c.req.param("id"), "space_not_found");
      const b = await body<ArchiveImportRequest>(c, ARCHIVE_IMPORT_SCHEMA, 5_000_000);
      return c.json(imports.archives.create(u, spaceId, b), 202);
    });
    r.get("/archive-imports", requireAuth, (c) => c.json(imports.archives.list(c.get("auth").user)));
    r.get("/archive-imports/:id", requireAuth, (c) => c.json(imports.archives.get(c.get("auth").user, uuidParam(c.req.param("id")))));

    r.get("/imports/:id", requireAuth, (c) => c.json(imports.get(c.get("auth").user, uuidParam(c.req.param("id")))));

    r.delete("/imports/:id", requireAuth, (c) => {
      imports.cancel(c.get("auth").user, uuidParam(c.req.param("id")));
      return c.body(null, 204);
    });

    app.route("/v1", r);
  };
}
