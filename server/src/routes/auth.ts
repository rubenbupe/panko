/** `/v1/auth/*` and `/v1/me*` (AR §6.3, §6.4). */
import { Hono } from "hono";
import type { Role } from "@panko/core/sync";
import type { DeviceInput } from "../accounts";
import { body, clientIp, requestLang, requireAuth, sessionCookie, uuidParam, type AppEnv, type Ctx } from "../http";
import { templates } from "../mail";
import { acceptLanguageTag, LANGS, msg, resolveLang, t, userLang } from "../i18n";
import { HttpError, now } from "../util";
import { PANKO_EXPORT_TYPES, buildPankoExport, pankoArchiveName, writePankoArchive, type PankoExportType } from "@panko/core/importers";
import { cutoutBlobs } from "@panko/core/domain";

const deviceSchema = {
  type: "object",
  required: ["name", "platform"],
  additionalProperties: false,
  properties: {
    name: { type: "string", minLength: 1, maxLength: 100 },
    platform: { enum: ["ios", "android", "web"] },
    appVersion: { type: ["string", "null"], maxLength: 50 },
  },
};
const email = { type: "string", minLength: 3, maxLength: 254, pattern: "^[^@\\s]+@[^@\\s]+$" };

const registerSchema = {
  type: "object",
  required: ["email", "password", "name", "device"],
  additionalProperties: false,
  properties: {
    email,
    password: { type: "string" },
    name: { type: "string", minLength: 1, maxLength: 100 },
    locale: { type: ["string", "null"], maxLength: 35 },
    inviteToken: { type: ["string", "null"], maxLength: 200 },
    device: deviceSchema,
    session: { enum: ["token", "cookie"] },
  },
};
const loginSchema = {
  type: "object",
  required: ["email", "password", "device"],
  additionalProperties: false,
  properties: { email: { type: "string", maxLength: 254 }, password: { type: "string", maxLength: 1000 }, device: deviceSchema, session: { enum: ["token", "cookie"] } },
};

function sessionResponse(c: Ctx, userId: string, token: string, deviceId: string, mode: "token" | "cookie", status: 200 | 201) {
  const s = c.get("services");
  const user = s.accounts.userById(userId)!;
  const device = s.db.query("SELECT * FROM devices WHERE id = ?1").get(deviceId) as never;
  const payload = {
    ...(mode === "token" ? { token } : {}),
    device: s.accounts.deviceJson(device, deviceId),
    user: s.accounts.userJson(user),
    spaces: s.accounts.spacesOf(userId),
    capabilities: s.capabilities(user),
  };
  if (mode === "cookie") c.header("Set-Cookie", sessionCookie(s, token), { append: true });
  return c.json(payload, status);
}

export function authRoutes() {
  const r = new Hono<AppEnv>();

  r.post("/auth/register", async (c) => {
    const s = c.get("services");
    const ip = clientIp(c) ?? "unknown";
    s.limiter.hit(`register:${ip}`, 10, 3_600_000);
    const b = await body<{ email: string; password: string; name: string; locale?: string | null; inviteToken?: string | null; device: DeviceInput; session?: "token" | "cookie" }>(c, registerSchema);
    s.accounts.checkPassword(b.password);
    if (s.accounts.userByEmail(b.email)) throw new HttpError(409, "email_taken");
    let spaceInvite: string | null = null;
    let signupInvite: { id: string; email: string | null } | null = null;
    if (b.inviteToken) {
      const si = s.accounts.inviteByToken(b.inviteToken);
      if (si) {
        const state = s.accounts.inviteState(si);
        if (state) throw new HttpError(410, `invite_${state}`);
        spaceInvite = b.inviteToken;
      } else {
        const su = s.accounts.signupInviteByToken(b.inviteToken);
        if (!su) throw new HttpError(404, "invite_not_found");
        if (su.used_at) throw new HttpError(410, "invite_used_up");
        if (su.expires_at < now()) throw new HttpError(410, "invite_expired");
        signupInvite = su;
      }
    }
    if (!spaceInvite && !signupInvite && s.accounts.userCount() > 0 && !s.config.openSignup) throw new HttpError(403, "signup_closed");
    // without `locale`, the Accept-Language one if it is es/en (otherwise es-ES by default)
    const user = await s.accounts.createUser({ email: b.email, password: b.password, name: b.name, locale: b.locale ?? acceptLanguageTag(c.req.header("accept-language")), verified: !s.mailer.enabled });
    if (signupInvite) s.db.query("UPDATE signup_invites SET used_at = ?1, used_by = ?2 WHERE id = ?3").run(now(), user.id, signupInvite.id);
    if (spaceInvite) {
      const space = s.accounts.acceptInvite(spaceInvite, user.id);
      s.db.query("UPDATE users SET default_space_id = ?1 WHERE id = ?2").run(space.id, user.id);
    }
    if (s.mailer.enabled) {
      const t = s.accounts.createEmailToken(user.id, "verify", 48 * 3_600_000);
      const m = templates.verify(resolveLang(c.req.header("accept-language"), user.locale), user.name, `${s.config.publicUrl}/verify-email?token=${t}`);
      void s.mailer.send(user.email, m.subject, m.text);
    }
    const mode = b.session === "cookie" ? "cookie" : "token";
    const { token, device } = s.accounts.createDevice(user.id, b.device, clientIp(c));
    return sessionResponse(c, user.id, token, device.id, mode, 201);
  });

  r.post("/auth/login", async (c) => {
    const s = c.get("services");
    const ip = clientIp(c) ?? "unknown";
    const b = await body<{ email: string; password: string; device: DeviceInput; session?: "token" | "cookie" }>(c, loginSchema);
    const pairKey = `login:${ip}:${b.email.trim().toLowerCase()}`;
    s.limiter.hit(`login-ip:${ip}`, 30, 15 * 60_000);
    s.limiter.check(pairKey, 5, 15 * 60_000);
    const user = s.accounts.userByEmail(b.email);
    const ok = user ? await s.accounts.verifyPassword(user, b.password) : (await Bun.password.verify("x", "$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHQ$7a0tY0Vx0r6m0wN5e2sQ5sB3mQXl0G0J0f1v5y9B2nQ").catch(() => false));
    if (!user || !ok) {
      s.limiter.record(pairKey);
      s.log.info(`failed login for ${b.email.trim().toLowerCase()} from ${ip}`);
      throw new HttpError(401, "invalid_credentials");
    }
    if (user.disabled_at) throw new HttpError(401, "account_disabled");
    s.limiter.reset(pairKey);
    const mode = b.session === "cookie" ? "cookie" : "token";
    const { token, device } = s.accounts.createDevice(user.id, b.device, clientIp(c));
    return sessionResponse(c, user.id, token, device.id, mode, 200);
  });

  r.post("/auth/logout", requireAuth, (c) => {
    const s = c.get("services");
    const a = c.get("auth");
    if (a.device) {
      s.accounts.revokeDevice(a.device.id);
      s.events.closeDevice(a.user.id, a.device.id);
    }
    if (a.via === "cookie") c.header("Set-Cookie", sessionCookie(s, "", 0), { append: true });
    return c.body(null, 204);
  });

  r.post("/auth/verify-email", async (c) => {
    const s = c.get("services");
    s.limiter.hit(`verify:${clientIp(c) ?? "unknown"}`, 10, 3_600_000);
    const b = await body<{ token: string }>(c, { type: "object", required: ["token"], properties: { token: { type: "string", maxLength: 200 } } });
    const userId = s.accounts.useEmailToken(b.token, "verify");
    s.db.query("UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?1) WHERE id = ?2").run(now(), userId);
    s.events.send(userId, "capabilities", {});
    return c.body(null, 204);
  });

  r.post("/auth/verify-email/resend", requireAuth, (c) => {
    const s = c.get("services");
    const u = c.get("auth").user;
    s.limiter.hit(`verify-resend:${u.id}`, 5, 3_600_000);
    if (s.mailer.enabled && u.email_verified_at === null) {
      const t = s.accounts.createEmailToken(u.id, "verify", 48 * 3_600_000);
      const m = templates.verify(requestLang(c), u.name, `${s.config.publicUrl}/verify-email?token=${t}`);
      void s.mailer.send(u.email, m.subject, m.text);
    }
    return c.body(null, 204);
  });

  r.post("/auth/password/forgot", async (c) => {
    const s = c.get("services");
    s.limiter.hit(`forgot:${clientIp(c) ?? "unknown"}`, 10, 3_600_000);
    const b = await body<{ email: string }>(c, { type: "object", required: ["email"], properties: { email: { type: "string", maxLength: 254 } } });
    const u = s.accounts.userByEmail(b.email);
    if (u && s.mailer.enabled && !u.disabled_at) {
      const t = s.accounts.createEmailToken(u.id, "reset", 3_600_000);
      const m = templates.reset(resolveLang(c.req.header("accept-language"), u.locale), u.name, `${s.config.publicUrl}/reset-password?token=${t}`);
      void s.mailer.send(u.email, m.subject, m.text);
    }
    return c.body(null, 204);
  });

  r.post("/auth/password/reset", async (c) => {
    const s = c.get("services");
    s.limiter.hit(`reset:${clientIp(c) ?? "unknown"}`, 10, 3_600_000);
    const b = await body<{ token: string; password: string }>(c, { type: "object", required: ["token", "password"], properties: { token: { type: "string" }, password: { type: "string" } } });
    s.accounts.checkPassword(b.password);
    const userId = s.accounts.useEmailToken(b.token, "reset");
    s.db.query("UPDATE users SET password_hash = ?1 WHERE id = ?2").run(await s.accounts.hashPassword(b.password), userId);
    for (const d of s.accounts.revokeAllDevices(userId, null)) s.events.send(userId, "revoked", {}, { onlyDevice: d, closeAfter: true });
    return c.body(null, 204);
  });

  r.post("/auth/password/change", requireAuth, async (c) => {
    const s = c.get("services");
    const a = c.get("auth");
    const b = await body<{ currentPassword: string; newPassword: string }>(c, {
      type: "object",
      required: ["currentPassword", "newPassword"],
      properties: { currentPassword: { type: "string" }, newPassword: { type: "string" } },
    });
    if (!(await s.accounts.verifyPassword(a.user, b.currentPassword))) throw new HttpError(401, "invalid_credentials", msg("current_password_wrong"));
    s.accounts.checkPassword(b.newPassword);
    s.db.query("UPDATE users SET password_hash = ?1 WHERE id = ?2").run(await s.accounts.hashPassword(b.newPassword), a.user.id);
    for (const d of s.accounts.revokeAllDevices(a.user.id, a.device?.id ?? null)) s.events.send(a.user.id, "revoked", {}, { onlyDevice: d, closeAfter: true });
    return c.body(null, 204);
  });

  // ── /me ──

  r.get("/me", requireAuth, (c) => {
    const s = c.get("services");
    const u = c.get("auth").user;
    return c.json({ user: s.accounts.userJson(u), capabilities: s.capabilities(u) });
  });

  r.patch("/me", requireAuth, async (c) => {
    const s = c.get("services");
    const u = c.get("auth").user;
    const b = await body<{ name?: string; locale?: string; units?: "metric" | "imperial"; defaultSpaceId?: string; cardPhotos?: "full" | "cutout"; cutoutMethod?: "device" | "device+ai" | "ai"; cardDesign?: { preset: string; design?: Record<string, unknown> } }>(c, {
      type: "object",
      additionalProperties: false,
      properties: {
        name: { type: "string", minLength: 1, maxLength: 100 },
        locale: { type: "string", minLength: 2, maxLength: 35 },
        units: { enum: ["metric", "imperial"] },
        defaultSpaceId: { type: "string" },
        cardPhotos: { enum: ["full", "cutout"] },
        cutoutMethod: { enum: ["device", "device+ai", "ai"] },
        // the card design (AR §4.7): stored as the apps send it; each app reads what it knows and falls back to its default
        cardDesign: {
          type: "object",
          additionalProperties: false,
          required: ["preset"],
          properties: { preset: { type: "string", minLength: 1, maxLength: 40 }, design: { type: "object" } },
        },
      },
    });
    const design = b.cardDesign !== undefined ? JSON.stringify(b.cardDesign) : null;
    if (design && design.length > 8192) throw new HttpError(400, "invalid_request", "cardDesign is too large");
    if (b.defaultSpaceId !== undefined) s.accounts.requireRole(b.defaultSpaceId.toLowerCase(), u.id, "viewer");
    s.db
      .query("UPDATE users SET name = COALESCE(?1, name), locale = COALESCE(?2, locale), default_space_id = COALESCE(?3, default_space_id), units = COALESCE(?5, units) WHERE id = ?4")
      .run(b.name ?? null, b.locale ?? null, b.defaultSpaceId?.toLowerCase() ?? null, u.id, b.units ?? null);
    if (b.cardPhotos !== undefined || b.cutoutMethod !== undefined) {
      // Card style (AR §4.6): synced per account; the user's other devices refresh `GET /v1/me` on the `me` event.
      // `cutout_method_at` marks a real change of method: covers set before it go to the AI only by batch.
      const methodAt = b.cutoutMethod !== undefined && b.cutoutMethod !== u.cutout_method ? Date.now() : null;
      s.db
        .query("UPDATE users SET card_photos = COALESCE(?1, card_photos), cutout_method = COALESCE(?2, cutout_method), cutout_method_at = COALESCE(?4, cutout_method_at) WHERE id = ?3")
        .run(b.cardPhotos ?? null, b.cutoutMethod ?? null, u.id, methodAt);
      s.events.send(u.id, "me", {});
    }
    if (design) {
      s.db.query("UPDATE users SET card_design = ?1 WHERE id = ?2").run(design, u.id);
      s.events.send(u.id, "me", {});
    }
    if (b.name) {
      // Rename the personal space only while it still has its default name (in any language).
      const newName = t(userLang(b.locale ?? u.locale), "personal_space_name", { name: b.name }).slice(0, 100);
      const [oldEs, oldEn] = LANGS.map((l) => t(l, "personal_space_name", { name: u.name }).slice(0, 100));
      s.db.query("UPDATE spaces SET name = ?1 WHERE id = ?2 AND name IN (?3, ?4)").run(newName, u.personal_space_id, oldEs!, oldEn!);
    }
    return c.json(s.accounts.userJson(s.accounts.userById(u.id)!));
  });

  r.delete("/me", requireAuth, async (c) => {
    const s = c.get("services");
    const u = c.get("auth").user;
    const b = await body<{ password: string }>(c, { type: "object", required: ["password"], properties: { password: { type: "string" } } });
    if (!(await s.accounts.verifyPassword(u, b.password))) throw new HttpError(401, "invalid_credentials", msg("password_wrong"));
    const shared = s.db
      .query<{ space_id: string }, [string]>("SELECT space_id FROM memberships m JOIN spaces sp ON sp.id = m.space_id WHERE m.user_id = ?1 AND m.role = 'owner' AND sp.kind = 'shared'")
      .all(u.id);
    for (const { space_id } of shared) {
      const others = s.accounts.memberIds(space_id).filter((id) => id !== u.id);
      if (others.length && s.accounts.ownerCount(space_id) <= 1) throw new HttpError(409, "transfer_ownership_required");
    }
    const affected = new Set<string>();
    s.db.transaction(() => {
      for (const { space_id } of shared) {
        if (s.accounts.memberIds(space_id).length <= 1) {
          for (const m of s.accounts.memberIds(space_id)) affected.add(m);
          s.db.query("DELETE FROM records WHERE space_id = ?1").run(space_id);
          s.db.query("DELETE FROM recipes_fts WHERE space_id = ?1").run(space_id);
          s.db.query("DELETE FROM space_blobs WHERE space_id = ?1").run(space_id);
          s.db.query("DELETE FROM spaces WHERE id = ?1").run(space_id);
        }
      }
      for (const { space_id } of s.db.query<{ space_id: string }, [string]>("SELECT space_id FROM memberships WHERE user_id = ?1").all(u.id)) {
        for (const m of s.accounts.memberIds(space_id)) if (m !== u.id) affected.add(m);
      }
      const ps = u.personal_space_id;
      s.db.query("DELETE FROM records WHERE space_id = ?1").run(ps);
      s.db.query("DELETE FROM recipes_fts WHERE space_id = ?1").run(ps);
      s.db.query("DELETE FROM space_blobs WHERE space_id = ?1").run(ps);
      s.db.query("DELETE FROM spaces WHERE id = ?1").run(ps);
      s.db.query("DELETE FROM users WHERE id = ?1").run(u.id);
    })();
    s.events.send(u.id, "revoked", {}, { closeAfter: true });
    for (const m of affected) s.events.send(m, "spaces", {});
    return c.body(null, 204);
  });

  r.get("/me/capabilities", requireAuth, (c) => c.json(c.get("services").capabilities(c.get("auth").user)));

  r.get("/me/devices", requireAuth, (c) => {
    const s = c.get("services");
    const a = c.get("auth");
    return c.json({ items: s.accounts.devices(a.user.id).map((d) => s.accounts.deviceJson(d, a.device?.id ?? null)) });
  });

  r.patch("/me/devices/current", requireAuth, async (c) => {
    const s = c.get("services");
    const a = c.get("auth");
    if (!a.device) throw new HttpError(400, "invalid_request");
    const b = await body<{ name?: string; appVersion?: string }>(c, {
      type: "object",
      additionalProperties: false,
      properties: { name: { type: "string", minLength: 1, maxLength: 100 }, appVersion: { type: "string", maxLength: 50 } },
    });
    s.db.query("UPDATE devices SET name = COALESCE(?1, name), app_version = COALESCE(?2, app_version) WHERE id = ?3").run(b.name ?? null, b.appVersion ?? null, a.device.id);
    return c.json(s.accounts.deviceJson(s.db.query("SELECT * FROM devices WHERE id = ?1").get(a.device.id) as never, a.device.id));
  });

  r.delete("/me/devices/:id", requireAuth, (c) => {
    const s = c.get("services");
    const a = c.get("auth");
    const id = uuidParam(c.req.param("id"));
    const d = s.db.query<{ user_id: string }, [string]>("SELECT user_id FROM devices WHERE id = ?1 AND revoked_at IS NULL").get(id);
    if (!d || d.user_id !== a.user.id) throw new HttpError(404, "not_found");
    s.accounts.revokeDevice(id);
    s.events.send(a.user.id, "revoked", {}, { onlyDevice: id, closeAfter: true });
    return c.body(null, 204);
  });

  r.put("/me/devices/current/push", requireAuth, async (c) => {
    const s = c.get("services");
    const a = c.get("auth");
    if (!a.device) throw new HttpError(400, "invalid_request");
    const b = await body<{ provider: "apns" | "fcm" | "webpush"; token?: string; environment?: string; topic?: string; subscription?: unknown }>(c, {
      type: "object",
      required: ["provider"],
      properties: {
        provider: { enum: ["apns", "fcm", "webpush"] },
        token: { type: "string", maxLength: 4096 },
        environment: { enum: ["production", "sandbox"] },
        topic: { type: "string", maxLength: 200 },
        subscription: { type: "object", required: ["endpoint", "keys"], properties: { endpoint: { type: "string", maxLength: 2000 }, keys: { type: "object" } } },
      },
    });
    if (b.provider === "webpush" ? !b.subscription : !b.token) throw new HttpError(400, "invalid_request", msg("missing_push_token"));
    s.db
      .query("UPDATE devices SET push_provider = ?1, push_token = ?2, push_env = ?3, push_topic = ?4, push_subscription = ?5, push_updated_at = ?6 WHERE id = ?7")
      .run(b.provider, b.token ?? null, b.environment ?? null, b.topic ?? null, b.subscription ? JSON.stringify(b.subscription) : null, now(), a.device.id);
    return c.body(null, 204);
  });

  r.delete("/me/devices/current/push", requireAuth, (c) => {
    const s = c.get("services");
    const a = c.get("auth");
    if (a.device) s.db.query("UPDATE devices SET push_provider = NULL, push_token = NULL, push_env = NULL, push_topic = NULL, push_subscription = NULL, push_updated_at = NULL WHERE id = ?1").run(a.device.id);
    return c.body(null, 204);
  });

  /** The space as a `.panko` library archive (docs/PANKO-FORMAT.md), the same file the apps and the web write. */
  r.get("/me/export", requireAuth, async (c) => {
    const s = c.get("services");
    const u = c.get("auth").user;
    const spaceId = (c.req.query("spaceId") ?? u.personal_space_id).toLowerCase();
    const { space } = s.accounts.requireRole(spaceId, u.id, "viewer" as Role);
    const records: Partial<Record<PankoExportType, Record<string, unknown>[]>> = {};
    for (const type of PANKO_EXPORT_TYPES) records[type] = s.records.list(spaceId, type).map((r) => ({ id: r.id, ...r.values }));
    const doc = buildPankoExport({ records, spaceName: space.name, exportedAt: now() });
    const hashes = new Set<string>();
    for (const r of doc.records.recipe) {
      for (const i of (r.images as { hash?: string }[] | undefined) ?? []) if (i.hash) hashes.add(i.hash);
      for (const sec of (r.steps as { items: { imageHash?: string | null }[] }[] | undefined) ?? []) for (const st of sec.items) if (st.imageHash) hashes.add(st.imageHash);
      for (const h of cutoutBlobs(r.cutouts)) hashes.add(h);
    }
    const photos = new Map<string, Uint8Array>();
    for (const h of hashes) if (s.blobs.exists(h)) photos.set(h, new Uint8Array(await s.blobs.file(h).arrayBuffer()));
    const zip = await writePankoArchive(doc, photos, "server", new Date(doc.exportedAt));
    c.header("Content-Type", "application/octet-stream");
    c.header("Content-Disposition", `attachment; filename="${pankoArchiveName(new Date(doc.exportedAt))}"`);
    return c.body(zip as never);
  });

  return r;
}
