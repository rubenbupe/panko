/** Spaces, members, invitations (AR §6.5), sync, blobs, records (§6.7) and search (§6.10). */
import { Hono } from "hono";
import { RECORD_TYPES, validators, type RecordType } from "@panko/core/schema";
import type { Role, SyncRequestBody } from "@panko/core/sync";
import { ROLE_RANK } from "../accounts";
import { sniffImage } from "../blobs";
import { parseThumbWidth } from "../image-processing";
import { imageSize } from "../import/images";
import { body, requestLang, requireAuth, requireVerified, uuidParam, type AppEnv, type Ctx } from "../http";
import { codeMessage, DEFAULT_LANG, msg, t } from "../i18n";
import { REVISIONED_TYPES } from "../revisions";
import { HttpError, decodeCursor, encodeCursor, hmacSha256, now, timingSafeEqual } from "../util";

const ROLES = ["viewer", "editor", "owner"];

function spaceId(c: Ctx): string {
  return uuidParam(c.req.param("id"), "space_not_found");
}

function hashParam(v: string | undefined): string {
  const h = (v ?? "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(h)) throw new HttpError(404, "not_found");
  return h;
}

/** Signed URL of a blob (`GET /v1/b/{token}`), valid for 1 h. */
export function signedBlobUrl(c: { secret: string; config: { publicUrl: string } }, spaceId: string, hash: string, ttlMs = 3_600_000): string {
  const payload = Buffer.from(JSON.stringify({ s: spaceId, h: hash, e: now() + ttlMs })).toString("base64url");
  return `${c.config.publicUrl}/v1/b/${payload}.${hmacSha256(c.secret, `blob:${payload}`)}`;
}

export function spaceRoutes() {
  const r = new Hono<AppEnv>();

  // ── Spaces ──

  r.get("/spaces", requireAuth, (c) => c.json({ items: c.get("services").accounts.spacesOf(c.get("auth").user.id) }));

  r.post("/spaces", requireAuth, async (c) => {
    const s = c.get("services");
    const u = c.get("auth").user;
    s.limiter.hit(`spaces:${u.id}`, 20, 86_400_000);
    const b = await body<{ name: string }>(c, { type: "object", required: ["name"], additionalProperties: false, properties: { name: { type: "string", minLength: 1, maxLength: 100 } } });
    const space = s.accounts.createSpace(u.id, b.name.trim() || t(requestLang(c), "shared_space_name"));
    s.events.send(u.id, "spaces", {});
    return c.json(space, 201);
  });

  r.get("/spaces/:id", requireAuth, (c) => {
    const s = c.get("services");
    const { space, role } = s.accounts.requireRole(spaceId(c), c.get("auth").user.id, "viewer");
    return c.json({ ...s.accounts.spaceJson(space, role), members: s.accounts.members(space.id, role) });
  });

  r.patch("/spaces/:id", requireAuth, async (c) => {
    const s = c.get("services");
    const { space, role } = s.accounts.requireRole(spaceId(c), c.get("auth").user.id, "owner");
    const b = await body<{ name: string }>(c, { type: "object", required: ["name"], additionalProperties: false, properties: { name: { type: "string", minLength: 1, maxLength: 100 } } });
    s.db.query("UPDATE spaces SET name = ?1 WHERE id = ?2").run(b.name.trim(), space.id);
    for (const m of s.accounts.memberIds(space.id)) s.events.send(m, "spaces", {});
    return c.json(s.accounts.spaceJson(s.accounts.space(space.id)!, role));
  });

  r.delete("/spaces/:id", requireAuth, (c) => {
    const s = c.get("services");
    const { space } = s.accounts.requireRole(spaceId(c), c.get("auth").user.id, "owner");
    if (space.kind === "personal") throw new HttpError(403, "forbidden", msg("personal_no_delete"));
    const members = s.accounts.memberIds(space.id);
    s.db.transaction(() => {
      s.db.query("DELETE FROM records WHERE space_id = ?1").run(space.id);
      s.db.query("DELETE FROM recipes_fts WHERE space_id = ?1").run(space.id);
      s.db.query("DELETE FROM space_blobs WHERE space_id = ?1").run(space.id);
      s.db.query("UPDATE users SET default_space_id = personal_space_id WHERE default_space_id = ?1").run(space.id);
      s.db.query("DELETE FROM spaces WHERE id = ?1").run(space.id);
    })();
    for (const m of members) s.events.send(m, "spaces", {});
    return c.body(null, 204);
  });

  // ── Members ──

  r.patch("/spaces/:id/members/:userId", requireAuth, async (c) => {
    const s = c.get("services");
    const { space } = s.accounts.requireRole(spaceId(c), c.get("auth").user.id, "owner");
    const target = uuidParam(c.req.param("userId"));
    const b = await body<{ role: Role }>(c, { type: "object", required: ["role"], additionalProperties: false, properties: { role: { enum: ROLES } } });
    const current = s.accounts.role(space.id, target);
    if (!current) throw new HttpError(404, "not_found");
    if (space.kind === "personal") throw new HttpError(403, "forbidden");
    if (current === "owner" && b.role !== "owner" && s.accounts.ownerCount(space.id) <= 1) throw new HttpError(409, "last_owner");
    s.db.query("UPDATE memberships SET role = ?1 WHERE space_id = ?2 AND user_id = ?3").run(b.role, space.id, target);
    s.events.send(target, "spaces", {});
    const m = s.accounts.members(space.id, "owner").find((x) => x.userId === target)!;
    return c.json(m);
  });

  r.delete("/spaces/:id/members/:userId", requireAuth, (c) => {
    const s = c.get("services");
    const me = c.get("auth").user;
    const raw = c.req.param("userId");
    const target = raw === "me" ? me.id : uuidParam(raw);
    const id = spaceId(c);
    const { space } = s.accounts.requireRole(id, me.id, target === me.id ? "viewer" : "owner");
    if (space.kind === "personal") throw new HttpError(403, "forbidden", msg("personal_no_leave"));
    const role = s.accounts.role(space.id, target);
    if (!role) throw new HttpError(404, "not_found");
    const members = s.accounts.memberIds(space.id);
    if (role === "owner" && s.accounts.ownerCount(space.id) <= 1 && members.length > 1) throw new HttpError(409, "last_owner");
    s.db.transaction(() => {
      s.db.query("DELETE FROM memberships WHERE space_id = ?1 AND user_id = ?2").run(space.id, target);
      s.db.query("UPDATE users SET default_space_id = personal_space_id WHERE id = ?1 AND default_space_id = ?2").run(target, space.id);
      if (members.length <= 1) {
        // Last member: the space disappears.
        s.db.query("DELETE FROM records WHERE space_id = ?1").run(space.id);
        s.db.query("DELETE FROM recipes_fts WHERE space_id = ?1").run(space.id);
        s.db.query("DELETE FROM space_blobs WHERE space_id = ?1").run(space.id);
        s.db.query("DELETE FROM spaces WHERE id = ?1").run(space.id);
      }
    })();
    for (const m of members) s.events.send(m, "spaces", {});
    return c.body(null, 204);
  });

  // ── Invitations ──

  r.get("/spaces/:id/invites", requireAuth, (c) => {
    const s = c.get("services");
    const { space } = s.accounts.requireRole(spaceId(c), c.get("auth").user.id, "editor");
    const rows = s.db
      .query<Parameters<typeof s.accounts.inviteJson>[0], [string, number]>(
        "SELECT * FROM space_invites WHERE space_id = ?1 AND revoked_at IS NULL AND expires_at > ?2 AND uses < max_uses ORDER BY created_at DESC",
      )
      .all(space.id, now());
    return c.json({ items: rows.map((i) => s.accounts.inviteJson(i)) });
  });

  r.post("/spaces/:id/invites", requireAuth, async (c) => {
    const s = c.get("services");
    const u = c.get("auth").user;
    const { space, role } = s.accounts.requireRole(spaceId(c), u.id, "editor");
    requireVerified(c);
    if (space.kind === "personal") throw new HttpError(403, "forbidden", msg("personal_no_invite"));
    s.limiter.hit(`invites:${u.id}`, 50, 86_400_000);
    const b = await body<{ role: Role; expiresInHours?: number; maxUses?: number }>(c, {
      type: "object",
      required: ["role"],
      additionalProperties: false,
      properties: { role: { enum: ROLES }, expiresInHours: { type: "integer", minimum: 1, maximum: 720 }, maxUses: { type: "integer", minimum: 1, maximum: 50 } },
    });
    if (ROLE_RANK[b.role] > ROLE_RANK[role]) throw new HttpError(403, "forbidden", msg("invite_role_too_high"));
    return c.json(s.accounts.createInvite(space.id, u.id, b.role, b.expiresInHours ?? 168, b.maxUses ?? 1), 201);
  });

  r.delete("/spaces/:id/invites/:inviteId", requireAuth, (c) => {
    const s = c.get("services");
    const { space } = s.accounts.requireRole(spaceId(c), c.get("auth").user.id, "editor");
    const inv = s.accounts.inviteById(uuidParam(c.req.param("inviteId"), "invite_not_found"));
    if (!inv || inv.space_id !== space.id) throw new HttpError(404, "invite_not_found");
    s.db.query("UPDATE space_invites SET revoked_at = COALESCE(revoked_at, ?1) WHERE id = ?2").run(now(), inv.id);
    return c.body(null, 204);
  });

  r.get("/invites/:token", (c) => {
    const s = c.get("services");
    s.limiter.hit(`invite-preview:${c.req.header("x-forwarded-for") ?? "ip"}`, 60, 60_000);
    const token = c.req.param("token");
    const inv = s.accounts.inviteByToken(token);
    if (!inv) {
      const su = s.accounts.signupInviteByToken(token);
      if (!su) throw new HttpError(404, "invite_not_found");
      const reason = su.used_at ? "used_up" : su.expires_at < now() ? "expired" : null;
      return c.json({ kind: "signup", spaceName: null, invitedBy: null, role: null, expiresAt: su.expires_at, valid: !reason, reason, signupAllowed: !reason });
    }
    const space = s.accounts.space(inv.space_id);
    const reason = s.accounts.inviteState(inv);
    return c.json({
      kind: "space",
      spaceName: space?.name ?? "",
      invitedBy: s.accounts.userById(inv.created_by)?.name ?? "",
      role: inv.role,
      expiresAt: inv.expires_at,
      valid: !reason,
      reason,
      signupAllowed: !reason,
    });
  });

  r.post("/invites/:token/accept", requireAuth, (c) => {
    const s = c.get("services");
    const u = c.get("auth").user;
    s.limiter.hit(`invite-accept:${u.id}`, 30, 3_600_000);
    const space = s.accounts.acceptInvite(c.req.param("token"), u.id);
    for (const m of s.accounts.memberIds(space.id)) s.events.send(m, "spaces", {});
    return c.json(space);
  });

  // ── Sync ──

  r.post("/spaces/:id/sync", requireAuth, async (c) => {
    const s = c.get("services");
    const a = c.get("auth");
    const id = spaceId(c);
    const { role } = s.accounts.requireRole(id, a.user.id, "viewer");
    const b = await body<SyncRequestBody>(c, validators.syncRequest as never, 5_000_000);
    const res = s.records.sync(
      id,
      b,
      { userId: a.user.id, role, personalSpaceId: a.user.personal_space_id, now: s.now(), maxSkewMs: s.config.syncMaxSkewMs },
      a.device?.id ?? null,
    );
    if (!res.ok) {
      const e = res.error;
      // core's text is in Spanish: it is translated by code (forbidden in sync = read-only)
      throw new HttpError(e.status, e.code, e.code === "forbidden" ? msg("read_only") : codeMessage(DEFAULT_LANG, e.code) ? undefined : e.message);
    }
    return c.json(res.body);
  });

  r.get("/spaces/:id/records/:type/:recordId", requireAuth, (c) => {
    const s = c.get("services");
    const id = spaceId(c);
    s.accounts.requireRole(id, c.get("auth").user.id, "viewer");
    const type = c.req.param("type") as RecordType;
    if (!(RECORD_TYPES as readonly string[]).includes(type)) throw new HttpError(404, "not_found");
    const rec = s.records.getRecord(id, type, uuidParam(c.req.param("recordId")));
    if (!rec) throw new HttpError(404, "not_found");
    const fields: Record<string, unknown> = {};
    for (const [k, f] of Object.entries(rec.fields)) fields[k] = f;
    return c.json({ type: rec.type, id: rec.id, seq: rec.seq, fields, meta: rec.meta });
  });

  // ── Edit history (recipes) ──

  /** Record with history the caller can read (404 if the type has no history or the record does not exist). */
  const historyTarget = (c: Ctx) => {
    const s = c.get("services");
    const id = spaceId(c);
    s.accounts.requireRole(id, c.get("auth").user.id, "viewer");
    const type = c.req.param("type") ?? "";
    if (!REVISIONED_TYPES.has(type)) throw new HttpError(404, "not_found");
    const recordId = uuidParam(c.req.param("recordId"));
    const current = s.records.values(id, type as RecordType, recordId);
    if (!current) throw new HttpError(404, "not_found");
    return { s, id, type, recordId, current };
  };

  r.get("/spaces/:id/records/:type/:recordId/revisions", requireAuth, (c) => {
    const { s, id, type, recordId } = historyTarget(c);
    const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") ?? 30) || 30));
    const raw = c.req.query("cursor");
    let before: number | null = null;
    if (raw) {
      const cur = decodeCursor<{ c: number }>(raw);
      if (!cur || typeof cur.c !== "number") throw new HttpError(400, "invalid_request", msg("invalid_cursor"));
      before = cur.c;
    }
    const page = s.records.revisions.list(id, type, recordId, { before, limit });
    return c.json({ revisions: page.items, nextCursor: page.next === null ? null : encodeCursor({ c: page.next }) });
  });

  r.get("/spaces/:id/records/:type/:recordId/revisions/:revisionId", requireAuth, (c) => {
    const { s, id, type, recordId, current } = historyTarget(c);
    const rev = s.records.revisions.get(id, type, recordId, uuidParam(c.req.param("revisionId")), current);
    if (!rev) throw new HttpError(404, "not_found");
    return c.json(rev);
  });

  // ── Blobs ──

  r.put("/spaces/:id/blobs/:hash", requireAuth, async (c) => {
    const s = c.get("services");
    const id = spaceId(c);
    s.accounts.requireRole(id, c.get("auth").user.id, "editor");
    const hash = hashParam(c.req.param("hash"));
    const len = Number(c.req.header("content-length") ?? "0");
    if (len > s.config.blobMaxBytes) throw new HttpError(413, "payload_too_large");
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    // Photos are resized by the clients (JPEG ≤ 1600 px, quality 0.82): here they are only checked.
    if (sniffImage(bytes)) {
      const size = imageSize(bytes);
      const side = size ? Math.max(size.width, size.height) : 0;
      if (bytes.length > s.config.photoMaxBytes || side > s.config.photoMaxSide) {
        throw new HttpError(422, "photo_too_large", msg("photo_too_large", { side: s.config.photoMaxSide, mb: Math.round(s.config.photoMaxBytes / 1024 / 1024) }));
      }
    }
    await s.blobs.put(hash, bytes, c.req.header("content-type") ?? null);
    s.blobs.link(id, hash);
    return c.body(null, 204);
  });

  const readBlob = async (c: Ctx, head: boolean) => {
    const s = c.get("services");
    const id = spaceId(c);
    s.accounts.requireRole(id, c.get("auth").user.id, "viewer");
    const hash = hashParam(c.req.param("hash"));
    const w = parseThumbWidth(c.req.query("w"));
    const info = s.blobs.isLinked(id, hash) ? s.blobs.info(hash) : null;
    if (!info || !s.blobs.exists(hash)) throw new HttpError(404, "not_found");
    if (w) {
      // Derived WebP thumbnail (longest side ≤ w), generated on demand and stored on disk.
      const etag = `"${hash}-w${w}"`;
      const cache = "private, max-age=31536000, immutable";
      if (c.req.header("if-none-match") === etag) return new Response(null, { status: 304, headers: { ETag: etag, "Cache-Control": cache } });
      const file = Bun.file(await s.blobs.thumbnail(hash, w));
      return new Response(head ? null : file, { status: 200, headers: { "Content-Type": "image/webp", "Content-Length": String(file.size), "Cache-Control": cache, ETag: etag } });
    }
    const headers = {
      "Content-Type": info.mime,
      "Content-Length": String(info.size),
      "Cache-Control": "private, max-age=31536000, immutable",
      ETag: `"${hash}"`,
    };
    if (c.req.header("if-none-match") === `"${hash}"`) return new Response(null, { status: 304, headers: { ETag: headers.ETag, "Cache-Control": headers["Cache-Control"] } });
    return new Response(head ? null : s.blobs.file(hash), { status: 200, headers });
  };
  r.on("HEAD", "/spaces/:id/blobs/:hash", requireAuth, (c) => readBlob(c, true));
  r.get("/spaces/:id/blobs/:hash", requireAuth, (c) => readBlob(c, c.req.method === "HEAD"));

  r.post("/spaces/:id/blobs/:hash/link", requireAuth, async (c) => {
    const s = c.get("services");
    const u = c.get("auth").user;
    const id = spaceId(c);
    s.accounts.requireRole(id, u.id, "editor");
    const hash = hashParam(c.req.param("hash"));
    const b = await body<{ fromSpaceId: string }>(c, { type: "object", required: ["fromSpaceId"], properties: { fromSpaceId: { type: "string" } } });
    const from = uuidParam(b.fromSpaceId, "space_not_found");
    s.accounts.requireRole(from, u.id, "viewer");
    if (!s.blobs.isLinked(from, hash) || !s.blobs.exists(hash)) throw new HttpError(404, "not_found");
    s.blobs.link(id, hash);
    return c.body(null, 204);
  });

  // Signed URL (no auth: the token is the credential).
  r.get("/b/:token", (c) => {
    const s = c.get("services");
    const [payload, sig] = c.req.param("token").split(".");
    if (!payload || !sig || !timingSafeEqual(sig, hmacSha256(s.secret, `blob:${payload}`))) throw new HttpError(404, "not_found");
    let p: { s: string; h: string; e: number };
    try {
      p = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    } catch {
      throw new HttpError(404, "not_found");
    }
    if (p.e < now() || !s.blobs.isLinked(p.s, p.h) || !s.blobs.exists(p.h)) throw new HttpError(404, "not_found");
    const info = s.blobs.info(p.h)!;
    return new Response(s.blobs.file(p.h), { headers: { "Content-Type": info.mime, "Cache-Control": "private, max-age=3600" } });
  });

  // ── Search ──

  r.get("/spaces/:id/search", requireAuth, (c) => {
    const s = c.get("services");
    const id = spaceId(c);
    s.accounts.requireRole(id, c.get("auth").user.id, "viewer");
    const q = (c.req.query("q") ?? "").slice(0, 200);
    const limit = Math.min(50, Math.max(1, Number(c.req.query("limit") ?? 20) || 20));
    const offset = c.req.query("cursor") ? Number(decodeCursor<{ o: number }>(c.req.query("cursor"))?.o ?? 0) : 0;
    const folderId = c.req.query("folderId")?.toLowerCase();
    const tagId = c.req.query("tagId")?.toLowerCase();
    const favorites = c.req.query("favorites") === "true";
    const matches = q.trim()
      ? s.records.search(id, q, 500, 0)
      : s.records
          .list(id, "recipe")
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .map((r) => ({ id: r.id, score: 0 }));
    const items: unknown[] = [];
    for (const m of matches) {
      const v = s.records.values(id, "recipe", m.id);
      if (!v || v.deleted === true) continue;
      const collectionIds = (v.collectionIds as string[] | undefined) ?? [];
      const tagIds = (v.tagIds as string[] | undefined) ?? [];
      if (folderId && !collectionIds.includes(folderId)) continue;
      if (tagId && !tagIds.includes(tagId)) continue;
      if (favorites && v.isFavorite !== true) continue;
      const images = (v.images as { hash: string }[] | undefined) ?? [];
      items.push({ id: m.id, title: v.title ?? "", summary: v.summary ?? null, totalTime: v.totalTime ?? null, imageHash: images[0]?.hash ?? null, collectionIds, tagIds, score: m.score });
    }
    const page = items.slice(offset, offset + limit);
    return c.json({ items: page, nextCursor: offset + limit < items.length ? encodeCursor({ o: offset + limit }) : null });
  });

  return r;
}

export type { RecordType };
