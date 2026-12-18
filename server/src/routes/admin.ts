/** `/v1/admin/*` (AR §6.11). */
import { Hono } from "hono";
import type { UserRow } from "../accounts";
import { body, requireAdmin, uuidParam, type AppEnv } from "../http";
import type { Services } from "../services";
import { msg } from "../i18n";
import { HttpError, decodeCursor, encodeCursor, now, utcDay } from "../util";

function adminUserJson(s: Services, u: UserRow) {
  const t = now();
  const lastSeen = s.db.query<{ n: number | null }, [string]>("SELECT MAX(last_seen_at) AS n FROM devices WHERE user_id = ?1").get(u.id)?.n ?? null;
  return {
    ...s.accounts.userJson(u),
    aiAccess: u.ai_access,
    aiEffective: s.aiEnabled(u).enabled,
    aiDailyLimit: s.aiLimit(u),
    videoDailyLimit: s.videoLimit(u),
    disabled: u.disabled_at !== null,
    lastSeenAt: lastSeen,
    usageToday: { ai: s.usage.used(u.id, "ai", t), video: s.usage.used(u.id, "video", t) },
  };
}

export function adminRoutes() {
  const r = new Hono<AppEnv>();
  r.use("/admin/*", requireAdmin);

  r.get("/admin/users", (c) => {
    const s = c.get("services");
    const q = `%${(c.req.query("q") ?? "").trim()}%`;
    const after = decodeCursor<{ c: number; i: string }>(c.req.query("cursor"));
    const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") ?? 50) || 50));
    const rows = s.db
      .query<UserRow, [string, number, string, number]>(
        `SELECT * FROM users WHERE (email LIKE ?1 OR name LIKE ?1) AND (created_at > ?2 OR (created_at = ?2 AND id > ?3))
         ORDER BY created_at, id LIMIT ?4`,
      )
      .all(q, after?.c ?? -1, after?.i ?? "", limit + 1);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return c.json({ items: page.map((u) => adminUserJson(s, u)), nextCursor: rows.length > limit && last ? encodeCursor({ c: last.created_at, i: last.id }) : null });
  });

  r.patch("/admin/users/:id", async (c) => {
    const s = c.get("services");
    const me = c.get("auth").user;
    const id = uuidParam(c.req.param("id"));
    const u = s.accounts.userById(id);
    if (!u) throw new HttpError(404, "not_found");
    const b = await body<{ aiAccess?: UserRow["ai_access"]; aiDailyLimit?: number | null; videoDailyLimit?: number | null; isAdmin?: boolean; disabled?: boolean }>(c, {
      type: "object",
      additionalProperties: false,
      properties: {
        aiAccess: { enum: ["default", "allow", "deny"] },
        aiDailyLimit: { type: ["integer", "null"], minimum: 0, maximum: 100000 },
        videoDailyLimit: { type: ["integer", "null"], minimum: 0, maximum: 100000 },
        isAdmin: { type: "boolean" },
        disabled: { type: "boolean" },
      },
    });
    if (id === me.id && (b.disabled === true || b.isAdmin === false)) throw new HttpError(409, "invalid_request", msg("self_admin"));
    s.db.transaction(() => {
      if (b.aiAccess !== undefined) s.db.query("UPDATE users SET ai_access = ?1 WHERE id = ?2").run(b.aiAccess, id);
      if (b.aiDailyLimit !== undefined) s.db.query("UPDATE users SET ai_daily_limit = ?1, ai_daily_limit_set = 1 WHERE id = ?2").run(b.aiDailyLimit, id);
      if (b.videoDailyLimit !== undefined) s.db.query("UPDATE users SET video_daily_limit = ?1, video_daily_limit_set = 1 WHERE id = ?2").run(b.videoDailyLimit, id);
      if (b.isAdmin !== undefined) s.db.query("UPDATE users SET is_admin = ?1 WHERE id = ?2").run(b.isAdmin ? 1 : 0, id);
      if (b.disabled !== undefined) s.db.query("UPDATE users SET disabled_at = ?1 WHERE id = ?2").run(b.disabled ? (u.disabled_at ?? now()) : null, id);
    })();
    if (b.disabled === true) {
      // Their streams are closed; subsequent requests get 401 account_disabled.
      s.events.send(id, "revoked", {}, { closeAfter: true });
    } else {
      s.events.send(id, "capabilities", {});
    }
    return c.json(adminUserJson(s, s.accounts.userById(id)!));
  });

  r.post("/admin/users/:id/password-reset-link", (c) => {
    const s = c.get("services");
    const id = uuidParam(c.req.param("id"));
    if (!s.accounts.userById(id)) throw new HttpError(404, "not_found");
    const ttl = 24 * 3_600_000;
    const token = s.accounts.createEmailToken(id, "reset", ttl);
    return c.json({ url: `${s.config.publicUrl}/reset-password?token=${token}`, expiresAt: now() + ttl });
  });

  r.post("/admin/signup-invites", async (c) => {
    const s = c.get("services");
    const b = await body<{ email?: string | null; expiresInHours?: number }>(c, {
      type: "object",
      additionalProperties: false,
      properties: { email: { type: ["string", "null"], maxLength: 254 }, expiresInHours: { type: "integer", minimum: 1, maximum: 720 } },
    });
    return c.json(s.accounts.createSignupInvite(c.get("auth").user.id, b.email?.trim() || null, b.expiresInHours ?? 168), 201);
  });

  r.get("/admin/signup-invites", (c) => {
    const s = c.get("services");
    const rows = s.db
      .query<{ id: string; email: string | null; created_by: string; expires_at: number; used_at: number | null; used_by: string | null; created_at: number }, []>(
        "SELECT id, email, created_by, expires_at, used_at, used_by, created_at FROM signup_invites ORDER BY created_at DESC LIMIT 200",
      )
      .all();
    return c.json({
      items: rows.map((r) => ({ id: r.id, email: r.email, createdBy: r.created_by, expiresAt: r.expires_at, usedAt: r.used_at, usedBy: r.used_by, createdAt: r.created_at })),
    });
  });

  r.delete("/admin/signup-invites/:id", (c) => {
    const s = c.get("services");
    const id = uuidParam(c.req.param("id"));
    const res = s.db.query("DELETE FROM signup_invites WHERE id = ?1").run(id);
    if (!res.changes) throw new HttpError(404, "not_found");
    return c.body(null, 204);
  });

  r.get("/admin/stats", (c) => {
    const s = c.get("services");
    const one = (sql: string, ...args: (string | number)[]) => (s.db.query(sql).get(...args) as { n: number | null } | null)?.n ?? 0;
    const dayStart = Date.parse(`${utcDay(now())}T00:00:00Z`);
    return c.json({
      users: one("SELECT COUNT(*) AS n FROM users"),
      spaces: one("SELECT COUNT(*) AS n FROM spaces"),
      records: one("SELECT COUNT(*) AS n FROM records WHERE deleted = 0"),
      blobsBytes: s.blobs.totalBytes(),
      importsToday: one("SELECT COUNT(*) AS n FROM import_jobs WHERE created_at >= ?1", dayStart),
      aiCostTodayUsd: Math.round(one("SELECT SUM(cost_usd) AS n FROM ai_usage WHERE created_at >= ?1", dayStart) * 10_000) / 10_000,
    });
  });

  return r;
}
