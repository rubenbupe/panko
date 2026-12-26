/** Users, devices (sessions), spaces, memberships and invitations (AR §3, §4.1, §6.3–6.5). */
import type { Database } from "bun:sqlite";
import { defaultUnitsForLocale } from "@panko/core/recipe";
import { uuidv4, uuidv7, type Role } from "@panko/core/sync";
import type { Config } from "./config";
import { msg, t as tr, userLang } from "./i18n";
import { HttpError, now, randomToken, sha256Hex } from "./util";

export interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  email_verified_at: number | null;
  locale: string;
  units: "metric" | "imperial";
  card_photos: "full" | "cutout";
  cutout_method: "device" | "device+ai" | "ai";
  cutout_method_at: number;
  card_design: string | null;
  is_admin: number;
  ai_access: "default" | "allow" | "deny";
  ai_daily_limit: number | null;
  video_daily_limit: number | null;
  ai_daily_limit_set: number;
  video_daily_limit_set: number;
  personal_space_id: string;
  default_space_id: string;
  disabled_at: number | null;
  created_at: number;
}

export interface DeviceRow {
  id: string;
  user_id: string;
  name: string;
  platform: string;
  app_version: string | null;
  token_hash: string;
  created_at: number;
  last_seen_at: number | null;
  last_ip: string | null;
  revoked_at: number | null;
  cookie_renewed_at: number | null;
  push_provider: string | null;
  push_updated_at: number | null;
}

export interface SpaceRowDb {
  id: string;
  name: string;
  kind: "personal" | "shared";
  epoch: string;
  seq: number;
  gc_seq: number;
  created_by: string | null;
  created_at: number;
}

export interface DeviceInput {
  name: string;
  platform: "ios" | "android" | "web";
  appVersion?: string | null;
}

export const ROLE_RANK: Record<Role, number> = { viewer: 0, editor: 1, owner: 2 };

export class Accounts {
  constructor(
    readonly db: Database,
    readonly config: Config,
  ) {}

  // ── Users ──

  userById(id: string): UserRow | null {
    return this.db.query<UserRow, [string]>("SELECT * FROM users WHERE id = ?1").get(id);
  }

  userByEmail(email: string): UserRow | null {
    return this.db.query<UserRow, [string]>("SELECT * FROM users WHERE email = ?1 COLLATE NOCASE").get(email.trim());
  }

  userCount(): number {
    return this.db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM users").get()!.n;
  }

  isAdmin(u: UserRow): boolean {
    return u.is_admin === 1 || this.config.adminEmails.includes(u.email.toLowerCase());
  }

  checkPassword(pw: unknown): string {
    if (typeof pw !== "string" || [...pw].length < this.config.passwordMinLength || [...pw].length > 256) {
      throw new HttpError(422, "weak_password", msg("password_length", { min: this.config.passwordMinLength }));
    }
    return pw;
  }

  async hashPassword(pw: string): Promise<string> {
    return Bun.password.hash(pw, { algorithm: "argon2id", memoryCost: 19456, timeCost: 2 });
  }

  async verifyPassword(u: UserRow, pw: string): Promise<boolean> {
    try {
      const ok = await Bun.password.verify(pw, u.password_hash);
      if (ok && !u.password_hash.includes("m=19456,t=2")) {
        this.db.query("UPDATE users SET password_hash = ?1 WHERE id = ?2").run(await this.hashPassword(pw), u.id);
      }
      return ok;
    } catch {
      return false;
    }
  }

  /** Creates user + personal space (+ invitation membership if any). Returns the user. */
  async createUser(input: { email: string; password: string; name: string; locale?: string | null; units?: "metric" | "imperial"; isAdmin?: boolean; verified?: boolean }): Promise<UserRow> {
    const email = input.email.trim();
    if (this.userByEmail(email)) throw new HttpError(409, "email_taken");
    const hash = await this.hashPassword(input.password);
    const t = now();
    const id = uuidv7(t);
    const spaceId = uuidv7(t);
    const first = this.userCount() === 0;
    this.db.transaction(() => {
      this.db
        .query("INSERT INTO spaces (id, name, kind, epoch, seq, gc_seq, created_by, created_at) VALUES (?1, ?2, 'personal', ?3, 0, 0, ?4, ?5)")
        .run(spaceId, tr(userLang(input.locale || "es-ES"), "personal_space_name", { name: input.name.trim() || email }).slice(0, 100), uuidv4(), id, t);
      this.db
        .query(
          `INSERT INTO users (id, email, name, password_hash, email_verified_at, locale, units, is_admin, personal_space_id, default_space_id, created_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?10, ?7, ?8, ?8, ?9)`,
        )
        .run(id, email, input.name.trim() || email.split("@")[0]!, hash, input.verified ? t : null, input.locale || "es-ES", first || input.isAdmin || this.config.adminEmails.includes(email.toLowerCase()) ? 1 : 0, spaceId, t, input.units ?? defaultUnitsForLocale(input.locale || "es-ES"));
      this.db.query("INSERT INTO memberships (space_id, user_id, role, joined_at) VALUES (?1, ?2, 'owner', ?3)").run(spaceId, id, t);
    })();
    return this.userById(id)!;
  }

  // ── Devices ──

  createDevice(userId: string, d: DeviceInput, ip: string | null): { token: string; device: DeviceRow } {
    const token = randomToken("pk_d_");
    const id = uuidv7();
    const t = now();
    this.db
      .query("INSERT INTO devices (id, user_id, name, platform, app_version, token_hash, created_at, last_seen_at, last_ip, cookie_renewed_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, ?8, ?7)")
      .run(id, userId, d.name.slice(0, 100), d.platform, d.appVersion ?? null, sha256Hex(token), t, ip);
    return { token, device: this.db.query<DeviceRow, [string]>("SELECT * FROM devices WHERE id = ?1").get(id)! };
  }

  deviceByToken(token: string): DeviceRow | null {
    return this.db.query<DeviceRow, [string]>("SELECT * FROM devices WHERE token_hash = ?1").get(sha256Hex(token));
  }

  devices(userId: string): DeviceRow[] {
    return this.db.query<DeviceRow, [string]>("SELECT * FROM devices WHERE user_id = ?1 AND revoked_at IS NULL ORDER BY created_at").all(userId);
  }

  revokeDevice(id: string): void {
    this.db.query("UPDATE devices SET revoked_at = ?1, push_provider = NULL, push_token = NULL, push_subscription = NULL WHERE id = ?2 AND revoked_at IS NULL").run(now(), id);
  }

  revokeAllDevices(userId: string, except: string | null): string[] {
    const ids = this.db
      .query<{ id: string }, [string, string]>("SELECT id FROM devices WHERE user_id = ?1 AND revoked_at IS NULL AND id != ?2")
      .all(userId, except ?? "")
      .map((r) => r.id);
    for (const id of ids) this.revokeDevice(id);
    return ids;
  }

  touchDevice(d: DeviceRow, ip: string | null): void {
    const t = now();
    if (d.last_seen_at && t - d.last_seen_at < 60_000) return;
    this.db.query("UPDATE devices SET last_seen_at = ?1, last_ip = ?2 WHERE id = ?3").run(t, ip, d.id);
  }

  deviceJson(d: DeviceRow, currentId: string | null) {
    return {
      id: d.id,
      name: d.name,
      platform: d.platform,
      appVersion: d.app_version,
      createdAt: d.created_at,
      lastSeenAt: d.last_seen_at,
      current: d.id === currentId,
      push: d.push_provider ? { provider: d.push_provider, updatedAt: d.push_updated_at } : null,
    };
  }

  userJson(u: UserRow) {
    return {
      id: u.id,
      email: u.email,
      name: u.name,
      locale: u.locale,
      units: u.units,
      cardPhotos: u.card_photos ?? "full",
      cutoutMethod: u.cutout_method ?? "device",
      cutoutMethodAt: u.cutout_method_at ?? 0,
      cardDesign: parseCardDesign(u.card_design),
      emailVerified: u.email_verified_at !== null,
      isAdmin: this.isAdmin(u),
      personalSpaceId: u.personal_space_id,
      defaultSpaceId: u.default_space_id,
      createdAt: u.created_at,
    };
  }

  // ── Spaces ──

  space(id: string): SpaceRowDb | null {
    return this.db.query<SpaceRowDb, [string]>("SELECT * FROM spaces WHERE id = ?1").get(id);
  }

  role(spaceId: string, userId: string): Role | null {
    return (this.db.query<{ role: Role }, [string, string]>("SELECT role FROM memberships WHERE space_id = ?1 AND user_id = ?2").get(spaceId, userId)?.role ?? null);
  }

  /** Checks membership with a minimum role; 404 if not a member (existence is not revealed), 403 if the role is not enough. */
  requireRole(spaceId: string, userId: string, min: Role): { space: SpaceRowDb; role: Role } {
    const space = this.space(spaceId);
    const role = space ? this.role(spaceId, userId) : null;
    if (!space || !role) throw new HttpError(404, "space_not_found");
    if (ROLE_RANK[role] < ROLE_RANK[min]) throw new HttpError(403, "forbidden", msg(min === "owner" ? "owner_only" : "read_only"));
    return { space, role };
  }

  memberIds(spaceId: string): string[] {
    return this.db.query<{ user_id: string }, [string]>("SELECT user_id FROM memberships WHERE space_id = ?1").all(spaceId).map((r) => r.user_id);
  }

  spacesOf(userId: string) {
    return this.db
      .query<SpaceRowDb & { role: Role; member_count: number }, [string]>(
        `SELECT s.*, m.role, (SELECT COUNT(*) FROM memberships m2 WHERE m2.space_id = s.id) AS member_count
         FROM spaces s JOIN memberships m ON m.space_id = s.id WHERE m.user_id = ?1 ORDER BY s.kind DESC, s.created_at`,
      )
      .all(userId)
      .map((s) => this.spaceJson(s, s.role, s.member_count));
  }

  spaceJson(s: SpaceRowDb, role: Role, memberCount?: number) {
    return {
      id: s.id,
      name: s.name,
      kind: s.kind,
      role,
      epoch: s.epoch,
      seq: s.seq,
      memberCount: memberCount ?? this.memberIds(s.id).length,
      createdAt: s.created_at,
    };
  }

  createSpace(userId: string, name: string) {
    const max = this.config.spacesMaxPerUser;
    if (max !== null) {
      const owned = this.db
        .query<{ n: number }, [string]>("SELECT COUNT(*) AS n FROM memberships m JOIN spaces s ON s.id = m.space_id WHERE m.user_id = ?1 AND m.role = 'owner' AND s.kind = 'shared'")
        .get(userId)!.n;
      if (owned >= max) throw new HttpError(409, "space_limit", msg("space_limit", { max }));
    }
    const t = now();
    const id = uuidv7(t);
    this.db.transaction(() => {
      this.db.query("INSERT INTO spaces (id, name, kind, epoch, seq, gc_seq, created_by, created_at) VALUES (?1, ?2, 'shared', ?3, 0, 0, ?4, ?5)").run(id, name, uuidv4(), userId, t);
      this.db.query("INSERT INTO memberships (space_id, user_id, role, joined_at) VALUES (?1, ?2, 'owner', ?3)").run(id, userId, t);
    })();
    return this.spaceJson(this.space(id)!, "owner", 1);
  }

  members(spaceId: string, viewerRole: Role) {
    return this.db
      .query<{ user_id: string; name: string; email: string; role: Role; joined_at: number; last_seen: number | null }, [string]>(
        `SELECT m.user_id, u.name, u.email, m.role, m.joined_at, (SELECT MAX(last_seen_at) FROM devices d WHERE d.user_id = u.id) AS last_seen
         FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.space_id = ?1 ORDER BY m.joined_at`,
      )
      .all(spaceId)
      .map((m) => ({ userId: m.user_id, name: m.name, email: viewerRole === "owner" ? m.email : null, role: m.role, joinedAt: m.joined_at, lastSeenAt: m.last_seen }));
  }

  ownerCount(spaceId: string): number {
    return this.db.query<{ n: number }, [string]>("SELECT COUNT(*) AS n FROM memberships WHERE space_id = ?1 AND role = 'owner'").get(spaceId)!.n;
  }

  // ── Space invitations ──

  createInvite(spaceId: string, createdBy: string, role: Role, expiresInHours: number, maxUses: number) {
    const token = randomToken("pk_i_");
    const id = uuidv7();
    const t = now();
    const expiresAt = t + expiresInHours * 3_600_000;
    this.db
      .query("INSERT INTO space_invites (id, space_id, token_hash, role, max_uses, uses, expires_at, created_by, created_at) VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7, ?8)")
      .run(id, spaceId, sha256Hex(token), role, maxUses, expiresAt, createdBy, t);
    return { ...this.inviteJson(this.inviteById(id)!), token, url: `${this.config.publicUrl}/i/${token}` };
  }

  inviteById(id: string) {
    return this.db.query<InviteRow, [string]>("SELECT * FROM space_invites WHERE id = ?1").get(id);
  }

  inviteByToken(token: string) {
    return this.db.query<InviteRow, [string]>("SELECT * FROM space_invites WHERE token_hash = ?1").get(sha256Hex(token));
  }

  inviteJson(i: InviteRow) {
    const creator = this.userById(i.created_by);
    return {
      id: i.id,
      spaceId: i.space_id,
      role: i.role,
      expiresAt: i.expires_at,
      maxUses: i.max_uses,
      uses: i.uses,
      createdBy: { id: i.created_by, name: creator?.name ?? "" },
      createdAt: i.created_at,
    };
  }

  inviteState(i: InviteRow): null | "expired" | "used_up" | "revoked" {
    if (i.revoked_at) return "revoked";
    if (i.expires_at < now()) return "expired";
    if (i.uses >= i.max_uses) return "used_up";
    return null;
  }

  /** Accepts an invitation (inside the caller's transaction, if any). Returns the space. */
  acceptInvite(token: string, userId: string) {
    const inv = this.inviteByToken(token);
    if (!inv) throw new HttpError(404, "invite_not_found");
    const existing = this.role(inv.space_id, userId);
    if (existing) return this.spaceJson(this.space(inv.space_id)!, existing);
    const state = this.inviteState(inv);
    if (state) throw new HttpError(410, `invite_${state}`);
    this.db.transaction(() => {
      this.db.query("UPDATE space_invites SET uses = uses + 1 WHERE id = ?1").run(inv.id);
      this.db.query("INSERT INTO memberships (space_id, user_id, role, joined_at) VALUES (?1, ?2, ?3, ?4)").run(inv.space_id, userId, inv.role, now());
    })();
    return this.spaceJson(this.space(inv.space_id)!, inv.role as Role);
  }

  // ── Sign-up invitations ──

  createSignupInvite(createdBy: string, email: string | null, expiresInHours: number) {
    const token = randomToken("pk_i_");
    const id = uuidv7();
    const t = now();
    const expiresAt = t + expiresInHours * 3_600_000;
    this.db.query("INSERT INTO signup_invites (id, token_hash, email, created_by, expires_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)").run(id, sha256Hex(token), email, createdBy, expiresAt, t);
    return { id, token, url: `${this.config.publicUrl}/i/${token}`, expiresAt, email };
  }

  signupInviteByToken(token: string) {
    return this.db
      .query<{ id: string; email: string | null; expires_at: number; used_at: number | null }, [string]>("SELECT id, email, expires_at, used_at FROM signup_invites WHERE token_hash = ?1")
      .get(sha256Hex(token));
  }

  // ── Email tokens ──

  createEmailToken(userId: string, purpose: "verify" | "reset", ttlMs: number): string {
    const token = randomToken("pk_e_");
    this.db.query("INSERT INTO email_tokens (token_hash, user_id, purpose, expires_at) VALUES (?1, ?2, ?3, ?4)").run(sha256Hex(token), userId, purpose, now() + ttlMs);
    return token;
  }

  useEmailToken(token: string, purpose: "verify" | "reset"): string {
    const r = this.db
      .query<{ user_id: string; expires_at: number; used_at: number | null }, [string, string]>("SELECT user_id, expires_at, used_at FROM email_tokens WHERE token_hash = ?1 AND purpose = ?2")
      .get(sha256Hex(token), purpose);
    if (!r || r.used_at || r.expires_at < now()) throw new HttpError(400, "invalid_request", msg("link_invalid"));
    this.db.query("UPDATE email_tokens SET used_at = ?1 WHERE token_hash = ?2").run(now(), sha256Hex(token));
    return r.user_id;
  }
}

export interface InviteRow {
  id: string;
  space_id: string;
  token_hash: string;
  role: Role;
  max_uses: number;
  uses: number;
  expires_at: number;
  created_by: string;
  created_at: number;
  revoked_at: number | null;
}

/** the account's card design (AR §4.7), or null when none was uploaded (or the stored text isn't an object) */
function parseCardDesign(text: string | null | undefined): Record<string, unknown> | null {
  if (!text) return null;
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}
