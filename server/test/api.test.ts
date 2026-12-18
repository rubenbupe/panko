import { afterEach, describe, expect, test } from "bun:test";
import { Hlc, SyncEngine, SyncHttpError, type HttpTransport } from "@panko/core/sync";
import { MemoryLocalStore } from "@panko/core/testing";
import { readPankoFile } from "@panko/core/importers";
import { validators } from "@panko/core/schema";
import { makeServer, memoryMailer, PASSWORD, pngBytes, sha256, vector, type TestServer } from "./helpers";

let srv: TestServer;
afterEach(() => srv?.close());

const T0 = "1764900000000-0000-aaaaaaaaaaaaaaaa";
const recipeChange = (id: string, title: string, t = `${Date.now()}-0000-aaaaaaaaaaaaaaaa`) => ({
  type: "recipe",
  id,
  fields: { title: { v: title, t }, createdAt: { v: 1764900000000, t }, deleted: { v: false, t } },
});
const RID = "0b9f6a3e-2c1d-4e5f-8a7b-9c0d1e2f3a4b";

describe("meta and links", () => {
  test("health, meta, .well-known, unknown route", async () => {
    srv = makeServer({ ANDROID_CERT_SHA256: "AA:BB", APPLE_APP_ID: "ABCDE12345.com.example.panko" });
    expect((await srv.req("GET", "/v1/health")).body).toEqual({ ok: true });
    const meta = await srv.req("GET", "/v1/meta");
    // empty server: the first account needs no invite, so sign-up reports open even with PANKO_OPEN_SIGNUP off
    expect(meta.body).toMatchObject({ apiVersion: 1, openSignup: true, emailVerification: "off" });
    await srv.register("first@panko.test");
    expect((await srv.req("GET", "/v1/meta")).body).toMatchObject({ openSignup: false });
    const aasa = await srv.req("GET", "/.well-known/apple-app-site-association");
    expect(aasa.body.applinks.details[0].appIDs).toEqual(["ABCDE12345.com.example.panko"]);
    const al = await srv.req("GET", "/.well-known/assetlinks.json");
    expect(al.body[0].target).toMatchObject({ package_name: "com.panko", sha256_cert_fingerprints: ["AA:BB"] });
    const nf = await srv.req("GET", "/v1/nope");
    expect([nf.status, nf.body.error.code]).toEqual([404, "not_found"]);
  });

  test("apple-app-site-association is empty without APPLE_APP_ID", async () => {
    srv = makeServer();
    const aasa = await srv.req("GET", "/.well-known/apple-app-site-association");
    expect(aasa.body).toEqual({ applinks: { details: [] }, webcredentials: { apps: [] } });
  });
});

describe("auth and account", () => {
  test("first user is admin; sign-up closed without invitation; login; rate limit", async () => {
    srv = makeServer();
    const a = await srv.register("ana@panko.test", { locale: "en-US" });
    expect(a.token).toMatch(/^pk_d_/);
    expect(a.user).toMatchObject({ email: "ana@panko.test", isAdmin: true, emailVerified: true, locale: "en-US", units: "imperial" });
    expect(a.spaces).toHaveLength(1);
    expect(a.spaces[0]).toMatchObject({ kind: "personal", role: "owner", seq: 0 });
    expect(a.capabilities.ai).toMatchObject({ enabled: false, reason: "not_configured" });
    const closed = await srv.req("POST", "/v1/auth/register", { body: { email: "x@panko.test", password: PASSWORD, name: "X", device: { name: "d", platform: "web" } } });
    expect([closed.status, closed.body.error.code]).toEqual([403, "signup_closed"]);
    const weak = await srv.req("POST", "/v1/auth/register", { body: { email: "x@panko.test", password: "corta", name: "X", device: { name: "d", platform: "web" } } });
    expect([weak.status, weak.body.error.code]).toEqual([422, "weak_password"]);
    const bad = await srv.req("POST", "/v1/auth/register", { body: { email: "x@panko.test" } });
    expect([bad.status, bad.body.error.code]).toEqual([400, "invalid_request"]);
    await srv.login("ANA@panko.test");
    for (let i = 0; i < 5; i++) {
      const r = await srv.req("POST", "/v1/auth/login", { body: { email: "ana@panko.test", password: "mala-contraseña", device: { name: "d", platform: "ios" } } });
      expect([r.status, r.body.error.code]).toEqual([401, "invalid_credentials"]);
    }
    const limited = await srv.req("POST", "/v1/auth/login", { body: { email: "ana@panko.test", password: PASSWORD, device: { name: "d", platform: "ios" } } });
    expect([limited.status, limited.body.error.code]).toEqual([429, "rate_limited"]);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    const nouser = await srv.req("POST", "/v1/auth/login", { body: { email: "nadie@panko.test", password: PASSWORD, device: { name: "d", platform: "ios" } } });
    expect([nouser.status, nouser.body.error.code]).toEqual([401, "invalid_credentials"]);
  });

  test("me, PATCH me (units), devices, logout and revocation", async () => {
    srv = makeServer();
    const a = await srv.register("ana@panko.test");
    expect(a.user.units).toBe("metric");
    const b = await srv.login("ana@panko.test");
    const me = await srv.req("GET", "/v1/me", { token: a.token });
    expect(me.body.user.email).toBe("ana@panko.test");
    const p = await srv.req("PATCH", "/v1/me", { token: a.token, body: { name: "Ana B", units: "imperial", locale: "es-MX" } });
    expect(p.body).toMatchObject({ name: "Ana B", units: "imperial", locale: "es-MX" });
    const spaces = await srv.req("GET", "/v1/spaces", { token: a.token });
    expect(spaces.body.items[0].name).toBe("Recetas de Ana B");
    const badUnits = await srv.req("PATCH", "/v1/me", { token: a.token, body: { units: "us" } });
    expect(badUnits.status).toBe(400);
    const devs = await srv.req("GET", "/v1/me/devices", { token: a.token });
    expect(devs.body.items).toHaveLength(2);
    expect(devs.body.items.filter((d: any) => d.current)).toHaveLength(1);
    const del = await srv.req("DELETE", `/v1/me/devices/${b.device.id}`, { token: a.token });
    expect(del.status).toBe(204);
    const revoked = await srv.req("GET", "/v1/me", { token: b.token });
    expect([revoked.status, revoked.body.error.code]).toEqual([401, "device_revoked"]);
    const push = await srv.req("PUT", "/v1/me/devices/current/push", { token: a.token, body: { provider: "webpush", subscription: { endpoint: "https://push.example/x", keys: { p256dh: "a", auth: "b" } } } });
    expect(push.status).toBe(204);
    const devs2 = await srv.req("GET", "/v1/me/devices", { token: a.token });
    expect(devs2.body.items[0].push.provider).toBe("webpush");
    expect((await srv.req("POST", "/v1/auth/logout", { token: a.token })).status).toBe(204);
    expect((await srv.req("GET", "/v1/me", { token: a.token })).body.error.code).toBe("device_revoked");
    expect((await srv.req("GET", "/v1/me")).body.error.code).toBe("unauthorized");
    expect((await srv.req("GET", "/v1/me", { token: "pk_d_inventado" })).body.error.code).toBe("unauthorized");
  });

  test("cookie session: CSRF requires X-Panko-Client: web on writes", async () => {
    srv = makeServer();
    const r = await srv.req("POST", "/v1/auth/register", { body: { email: "web@panko.test", password: PASSWORD, name: "Web", device: { name: "Chrome", platform: "web" }, session: "cookie" } });
    expect(r.status).toBe(201);
    expect(r.body.token).toBeUndefined();
    const setCookie = r.headers.get("set-cookie")!;
    expect(setCookie).toContain("panko_session=pk_d_");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    const cookie = setCookie.split(";")[0]!;
    expect((await srv.req("GET", "/v1/me", { cookie })).status).toBe(200);
    const noHeader = await srv.req("PATCH", "/v1/me", { cookie, body: { name: "W" } });
    expect([noHeader.status, noHeader.body.error.code]).toEqual([403, "forbidden"]);
    const ok = await srv.req("PATCH", "/v1/me", { cookie, body: { name: "W" }, headers: { "X-Panko-Client": "web" } });
    expect(ok.status).toBe(200);
    const out = await srv.req("POST", "/v1/auth/logout", { cookie, headers: { "X-Panko-Client": "web" } });
    expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  test("email verification, forgotten and changed password", async () => {
    const mailer = memoryMailer();
    srv = makeServer({ SMTP_HOST: "smtp.invalid", PANKO_REQUIRE_EMAIL_VERIFICATION: "true" }, { mailer });
    const a = await srv.register("ana@panko.test");
    expect(a.user.emailVerified).toBe(false);
    const verifyMail = mailer.sent!.at(-1)!;
    const token = /token=(pk_e_[\w-]+)/.exec(verifyMail.text)![1]!;
    expect((await srv.req("POST", "/v1/auth/verify-email", { body: { token } })).status).toBe(204);
    expect((await srv.req("GET", "/v1/me", { token: a.token })).body.user.emailVerified).toBe(true);
    expect((await srv.req("POST", "/v1/auth/verify-email", { body: { token } })).status).toBe(400);
    const other = await srv.login("ana@panko.test");
    const ch = await srv.req("POST", "/v1/auth/password/change", { token: a.token, body: { currentPassword: PASSWORD, newPassword: "otra-contraseña-456" } });
    expect(ch.status).toBe(204);
    expect((await srv.req("GET", "/v1/me", { token: other.token })).body.error.code).toBe("device_revoked");
    expect((await srv.req("GET", "/v1/me", { token: a.token })).status).toBe(200);
    expect((await srv.req("POST", "/v1/auth/password/forgot", { body: { email: "nadie@panko.test" } })).status).toBe(204);
    expect((await srv.req("POST", "/v1/auth/password/forgot", { body: { email: "ana@panko.test" } })).status).toBe(204);
    const reset = /token=(pk_e_[\w-]+)/.exec(mailer.sent!.at(-1)!.text)![1]!;
    expect((await srv.req("POST", "/v1/auth/password/reset", { body: { token: reset, password: "nueva-contraseña-789" } })).status).toBe(204);
    expect((await srv.req("GET", "/v1/me", { token: a.token })).body.error.code).toBe("device_revoked");
    await srv.login("ana@panko.test", "nueva-contraseña-789");
  });
});

describe("spaces, members and invitations", () => {
  test("create, invite, preview, accept (sign-up with invitation), roles, leave", async () => {
    srv = makeServer();
    const ana = await srv.register("ana@panko.test", { name: "Ana" });
    const sp = await srv.req("POST", "/v1/spaces", { token: ana.token, body: { name: "Familia" } });
    expect(sp.status).toBe(201);
    expect(sp.body).toMatchObject({ name: "Familia", kind: "shared", role: "owner", memberCount: 1 });
    const id = sp.body.id;
    for (let i = 2; i <= 5; i++) expect((await srv.req("POST", "/v1/spaces", { token: ana.token, body: { name: `Extra ${i}` } })).status).toBe(201);
    const over = await srv.req("POST", "/v1/spaces", { token: ana.token, body: { name: "Sexto" } });
    expect(over.status).toBe(409);
    expect(over.body.error.code).toBe("space_limit");
    const personalInvite = await srv.req("POST", `/v1/spaces/${ana.user.personalSpaceId}/invites`, { token: ana.token, body: { role: "editor" } });
    expect(personalInvite.status).toBe(403);
    const inv = await srv.req("POST", `/v1/spaces/${id}/invites`, { token: ana.token, body: { role: "editor", maxUses: 2 } });
    expect(inv.status).toBe(201);
    expect(inv.body.url).toBe(`http://localhost:8080/i/${inv.body.token}`);
    const prev = await srv.req("GET", `/v1/invites/${inv.body.token}`);
    expect(prev.body).toMatchObject({ spaceName: "Familia", invitedBy: "Ana", role: "editor", valid: true, reason: null });
    // Sign-up with an invitation even though sign-up is closed.
    const luis = await srv.register("luis@panko.test", { inviteToken: inv.body.token, name: "Luis" });
    expect(luis.spaces.map((s: any) => s.id)).toContain(id);
    expect(luis.user.defaultSpaceId).toBe(id);
    expect(luis.user.isAdmin).toBe(false);
    const detail = await srv.req("GET", `/v1/spaces/${id}`, { token: luis.token });
    expect(detail.body.members).toHaveLength(2);
    expect(detail.body.members.every((m: any) => m.email === null)).toBe(true);
    const ownerView = await srv.req("GET", `/v1/spaces/${id}`, { token: ana.token });
    expect(ownerView.body.members.map((m: any) => m.email)).toContain("luis@panko.test");
    // An editor cannot rename or change roles.
    expect((await srv.req("PATCH", `/v1/spaces/${id}`, { token: luis.token, body: { name: "x" } })).status).toBe(403);
    // The owner demotes Luis to viewer.
    const role = await srv.req("PATCH", `/v1/spaces/${id}/members/${luis.user.id}`, { token: ana.token, body: { role: "viewer" } });
    expect(role.body.role).toBe("viewer");
    // Viewer: read sync yes, push no.
    const pull = await srv.req("POST", `/v1/spaces/${id}/sync`, { token: luis.token, body: { cursor: 0, epoch: null, changes: [] } });
    expect(pull.status).toBe(200);
    const push = await srv.req("POST", `/v1/spaces/${id}/sync`, { token: luis.token, body: { cursor: 0, epoch: null, changes: [recipeChange(RID, "x")] } });
    expect(push.status === 403 || push.body.rejected?.[0]?.reason === "forbidden").toBe(true);
    // The last owner cannot demote themselves.
    const last = await srv.req("PATCH", `/v1/spaces/${id}/members/${ana.user.id}`, { token: ana.token, body: { role: "editor" } });
    expect([last.status, last.body.error.code]).toEqual([409, "last_owner"]);
    const leaveOwner = await srv.req("DELETE", `/v1/spaces/${id}/members/me`, { token: ana.token });
    expect([leaveOwner.status, leaveOwner.body.error.code]).toEqual([409, "last_owner"]);
    // Luis leaves; he no longer sees the space (404, not revealed).
    expect((await srv.req("DELETE", `/v1/spaces/${id}/members/me`, { token: luis.token })).status).toBe(204);
    const gone = await srv.req("GET", `/v1/spaces/${id}`, { token: luis.token });
    expect([gone.status, gone.body.error.code]).toEqual([404, "space_not_found"]);
    // Accept again with the same invitation (1 use left).
    const acc = await srv.req("POST", `/v1/invites/${inv.body.token}/accept`, { token: luis.token });
    expect(acc.body).toMatchObject({ id, role: "editor" });
    const used = await srv.req("GET", `/v1/invites/${inv.body.token}`);
    expect(used.body).toMatchObject({ valid: false, reason: "used_up" });
    // Revoke an invitation.
    const inv2 = await srv.req("POST", `/v1/spaces/${id}/invites`, { token: ana.token, body: { role: "viewer" } });
    expect((await srv.req("DELETE", `/v1/spaces/${id}/invites/${inv2.body.id}`, { token: ana.token })).status).toBe(204);
    const su = await srv.req("POST", "/v1/admin/signup-invites", { token: ana.token, body: {} });
    const eva = await srv.register("eva@panko.test", { inviteToken: su.body.token });
    const rev = await srv.req("POST", `/v1/invites/${inv2.body.token}/accept`, { token: eva.token });
    expect([rev.status, rev.body.error.code]).toEqual([410, "invite_revoked"]);
    // Delete the space (not the personal one).
    expect((await srv.req("DELETE", `/v1/spaces/${ana.user.personalSpaceId}`, { token: ana.token })).status).toBe(403);
    expect((await srv.req("DELETE", `/v1/spaces/${id}`, { token: ana.token })).status).toBe(204);
    expect((await srv.req("GET", `/v1/spaces/${id}`, { token: ana.token })).status).toBe(404);
    // /i/{token} page (invitation no longer exists: generic page).
    const page = await srv.req("GET", `/i/${inv.body.token}`);
    expect(page.status).toBe(200);
    expect(page.body).toContain("panko://invite/");
    expect(page.headers.get("content-security-policy")).toContain("default-src 'none'");
  });

  test("deleting the account requires handing over ownership", async () => {
    srv = makeServer();
    const ana = await srv.register("ana@panko.test");
    const sp = await srv.req("POST", "/v1/spaces", { token: ana.token, body: { name: "Compartido" } });
    const inv = await srv.req("POST", `/v1/spaces/${sp.body.id}/invites`, { token: ana.token, body: { role: "editor" } });
    const luis = await srv.register("luis@panko.test", { inviteToken: inv.body.token });
    const r = await srv.req("DELETE", "/v1/me", { token: ana.token, body: { password: PASSWORD } });
    expect([r.status, r.body.error.code]).toEqual([409, "transfer_ownership_required"]);
    expect((await srv.req("DELETE", "/v1/me", { token: luis.token, body: { password: PASSWORD } })).status).toBe(204);
    expect((await srv.req("GET", "/v1/me", { token: luis.token })).status).toBe(401);
    expect((await srv.req("DELETE", "/v1/me", { token: ana.token, body: { password: PASSWORD } })).status).toBe(204);
  });
});

describe("sync over HTTP", () => {
  test("sync-server.json against the real server", async () => {
    const v = vector("sync-server.json");
    for (const sc of v.scenarios) {
      srv = makeServer({ SYNC_MAX_SKEW_MS: String(v.maxSkewMs) });
      srv.setNow(v.serverNow);
      const ana = await srv.register("ana@panko.test");
      const owner = await srv.register("own@panko.test").catch(() => null);
      void owner;
      const sp = await srv.req("POST", "/v1/spaces", { token: ana.token, body: { name: "Vectores" } });
      // The vector uses an editor.
      srv.services.db.query("UPDATE memberships SET role = 'editor' WHERE space_id = ?1").run(sp.body.id);
      let epoch: string | null = null;
      for (const [i, step] of sc.steps.entries()) {
        const body = JSON.parse(JSON.stringify(step.request).replaceAll('"$epoch"', JSON.stringify(epoch)));
        const res = await srv.req("POST", `/v1/spaces/${sp.body.id}/sync`, { token: ana.token, body });
        const label = `${sc.name} paso ${i}`;
        if (step.expectError) {
          expect([label, res.status, res.body.error?.code]).toEqual([label, step.expectError.status, step.expectError.code]);
          continue;
        }
        expect([label, res.status]).toEqual([label, 200]);
        epoch = res.body.epoch;
        const { changes, changeIds, ...rest } = step.expect;
        expect([label, res.body]).toMatchObject([label, rest]);
        if (changeIds) expect([label, res.body.changes.map((c: any) => c.id)]).toEqual([label, changeIds]);
        if (changes) {
          expect([label, res.body.changes.length]).toEqual([label, changes.length]);
          changes.forEach((ec: any, j: number) => {
            const { fieldsInclude, ...base } = ec;
            expect([label, j, res.body.changes[j]]).toMatchObject([label, j, base]);
            if (fieldsInclude) expect([label, j, res.body.changes[j].fields]).toMatchObject([label, j, fieldsInclude]);
          });
        }
      }
      srv.close();
      srv = undefined as never;
    }
  });

  test("wrong space and cursor_expired after tombstone GC", async () => {
    srv = makeServer({ TOMBSTONE_TTL_DAYS: "1" });
    const ana = await srv.register("ana@panko.test");
    const luis = await srv.register("luis@panko.test").catch(() => null);
    expect(luis).toBeNull(); // sign-up closed
    const ps = ana.user.personalSpaceId;
    const t = `${Date.now() - 3 * 86_400_000}-0000-aaaaaaaaaaaaaaaa`;
    const r1 = await srv.req("POST", `/v1/spaces/${ps}/sync`, { token: ana.token, body: { cursor: 0, epoch: null, changes: [recipeChange(RID, "Vieja", t)] } });
    expect(r1.body.accepted).toBe(1);
    const t2 = `${Date.now() - 2 * 86_400_000}-0000-aaaaaaaaaaaaaaaa`;
    const del = await srv.req("POST", `/v1/spaces/${ps}/sync`, { token: ana.token, body: { cursor: 1, epoch: r1.body.epoch, changes: [{ type: "recipe", id: RID, fields: { deleted: { v: true, t: t2 } } }] } });
    expect(del.body.accepted).toBe(1);
    const other = "0b9f6a3e-2c1d-4e5f-8a7b-000000000099";
    await srv.req("POST", `/v1/spaces/${ps}/sync`, { token: ana.token, body: { cursor: 2, epoch: r1.body.epoch, changes: [recipeChange(other, "Nueva")] } });
    expect(srv.services.gcTombstones()).toBe(1);
    const expired = await srv.req("POST", `/v1/spaces/${ps}/sync`, { token: ana.token, body: { cursor: 1, epoch: r1.body.epoch, changes: [] } });
    expect([expired.status, expired.body.error.code]).toEqual([410, "cursor_expired"]);
    const fresh = await srv.req("POST", `/v1/spaces/${ps}/sync`, { token: ana.token, body: { cursor: 0, epoch: null, changes: [] } });
    expect(fresh.body.changes.map((c: any) => c.id)).toEqual([other]);
    const rec = await srv.req("GET", `/v1/spaces/${ps}/records/recipe/${other}`, { token: ana.token });
    expect(rec.body.fields.title.v).toBe("Nueva");
    expect((await srv.req("GET", `/v1/spaces/${ps}/records/recipe/${RID}`, { token: ana.token })).status).toBe(404);
    const search = await srv.req("GET", `/v1/spaces/${ps}/search?q=nuev`, { token: ana.token });
    expect(search.body.items.map((i: any) => i.id)).toEqual([other]);
    const unknown = await srv.req("POST", `/v1/spaces/0193aaaa-0000-7000-8000-000000000000/sync`, { token: ana.token, body: { cursor: 0, epoch: null, changes: [] } });
    expect([unknown.status, unknown.body.error.code]).toEqual([404, "space_not_found"]);
    const invalid = await srv.req("POST", `/v1/spaces/${ps}/sync`, { token: ana.token, body: { cursor: "x" } });
    expect(invalid.status).toBe(400);
  });

  test("two SyncEngine clients converge through the real server, with SSE", async () => {
    srv = makeServer();
    const ana = await srv.register("ana@panko.test");
    const ana2 = await srv.login("ana@panko.test");
    const ps = ana.user.personalSpaceId;
    const transport = (token: string): HttpTransport => ({
      async sync(spaceId, body) {
        const r = await srv.req("POST", `/v1/spaces/${spaceId}/sync`, { token, body });
        if (r.status !== 200) throw new SyncHttpError(r.status, r.body.error.code);
        return r.body;
      },
      async headBlob(spaceId, hash) {
        return (await srv.req("HEAD", `/v1/spaces/${spaceId}/blobs/${hash}`, { token })).status === 200;
      },
      async putBlob(spaceId, hash, bytes, contentType) {
        const r = await srv.req("PUT", `/v1/spaces/${spaceId}/blobs/${hash}`, { token, raw: bytes, headers: { "Content-Type": contentType } });
        if (r.status !== 204) throw new SyncHttpError(r.status, r.body.error.code);
      },
    });
    // SSE of the second device.
    const sse = await srv.fetch(new Request("http://localhost:8080/v1/events", { headers: { Authorization: `Bearer ${ana2.token}` } }));
    expect(sse.headers.get("content-type")).toContain("text/event-stream");
    const reader = sse.body!.getReader();
    const dec = new TextDecoder();
    const first = dec.decode((await reader.read()).value);
    expect(first).toContain("event: hello");
    expect(first).toContain(ps);

    const s1 = new MemoryLocalStore();
    const s2 = new MemoryLocalStore();
    const e1 = new SyncEngine({ store: s1, transport: transport(ana.token), clock: new Hlc("aaaaaaaaaaaaaaaa") });
    const e2 = new SyncEngine({ store: s2, transport: transport(ana2.token), clock: new Hlc("bbbbbbbbbbbbbbbb") });
    const img = pngBytes(7);
    const hash = sha256(img);
    s1.blobs.set(hash, { bytes: img, contentType: "image/png" } as never);
    s1.put(ps, SyncEngine.applyEdit(null, "recipe", RID, { title: "Tortilla", createdAt: Date.now(), deleted: false, images: [{ hash }] }, e1.stamp()));
    const o1 = await e1.syncSpace(ps);
    expect(o1).toMatchObject({ status: "ok", rejected: [] });
    const ev = dec.decode((await reader.read()).value);
    expect(ev).toContain("event: space");
    expect(ev).toContain(`"seq":1`);
    await e2.syncSpace(ps);
    expect(s2.values(ps, "recipe")[0]).toMatchObject({ title: "Tortilla" });
    // Concurrent edits of different fields.
    s1.put(ps, SyncEngine.applyEdit(s1.get(ps, "recipe", RID), "recipe", RID, { title: "Tortilla de patatas" }, e1.stamp()));
    s2.put(ps, SyncEngine.applyEdit(s2.get(ps, "recipe", RID), "recipe", RID, { rating: 5 }, e2.stamp()));
    await e1.syncSpace(ps);
    await e2.syncSpace(ps);
    await e1.syncSpace(ps);
    expect(s1.values(ps, "recipe")[0]).toMatchObject({ title: "Tortilla de patatas", rating: 5 });
    expect(s2.values(ps, "recipe")[0]).toMatchObject({ title: "Tortilla de patatas", rating: 5 });
    // The blob was uploaded and can be read.
    const blob = await srv.req("GET", `/v1/spaces/${ps}/blobs/${hash}`, { token: ana2.token });
    expect([blob.status, blob.headers.get("content-type"), blob.headers.get("etag")]).toEqual([200, "image/png", `"${hash}"`]);
    await reader.cancel();
  });
});

describe("blobs", () => {
  test("PUT validates hash and type; HEAD/GET per space; link between spaces; signed URL", async () => {
    srv = makeServer();
    const ana = await srv.register("ana@panko.test");
    const ps = ana.user.personalSpaceId;
    const img = pngBytes(1);
    const hash = sha256(img);
    const bad = await srv.req("PUT", `/v1/spaces/${ps}/blobs/${"0".repeat(64)}`, { token: ana.token, raw: img, headers: { "Content-Type": "image/png" } });
    expect([bad.status, bad.body.error.code]).toEqual([400, "invalid_request"]);
    const txt = new TextEncoder().encode("hola");
    const notImg = await srv.req("PUT", `/v1/spaces/${ps}/blobs/${sha256(txt)}`, { token: ana.token, raw: txt, headers: { "Content-Type": "image/png" } });
    expect([notImg.status, notImg.body.error.code]).toEqual([415, "unsupported_media"]);
    expect((await srv.req("HEAD", `/v1/spaces/${ps}/blobs/${hash}`, { token: ana.token })).status).toBe(404);
    expect((await srv.req("PUT", `/v1/spaces/${ps}/blobs/${hash}`, { token: ana.token, raw: img, headers: { "Content-Type": "image/png" } })).status).toBe(204);
    expect((await srv.req("HEAD", `/v1/spaces/${ps}/blobs/${hash}`, { token: ana.token })).status).toBe(200);
    const sp = await srv.req("POST", "/v1/spaces", { token: ana.token, body: { name: "Otro" } });
    expect((await srv.req("HEAD", `/v1/spaces/${sp.body.id}/blobs/${hash}`, { token: ana.token })).status).toBe(404);
    expect((await srv.req("POST", `/v1/spaces/${sp.body.id}/blobs/${hash}/link`, { token: ana.token, body: { fromSpaceId: ps } })).status).toBe(204);
    expect((await srv.req("GET", `/v1/spaces/${sp.body.id}/blobs/${hash}`, { token: ana.token })).status).toBe(200);
    const { signedBlobUrl } = await import("../src/routes/spaces");
    const url = signedBlobUrl(srv.services, ps, hash);
    const path = new URL(url).pathname;
    const signed = await srv.req("GET", path);
    expect([signed.status, signed.headers.get("content-type")]).toEqual([200, "image/png"]);
    const tampered = await srv.req("GET", path.slice(0, -2) + "xx");
    expect(tampered.status).toBe(404);
  });
});

describe("administration and capabilities", () => {
  test("admin changes AI access → capabilities event; disable account; sign-up invitations; stats", async () => {
    srv = makeServer({ AI_PROVIDER: "fake" });
    const admin = await srv.register("admin@panko.test");
    expect(admin.capabilities.ai).toMatchObject({ enabled: true, reason: null });
    const inv = await srv.req("POST", "/v1/admin/signup-invites", { token: admin.token, body: { email: "luis@panko.test" } });
    expect(inv.status).toBe(201);
    const preview = await srv.req("GET", `/v1/invites/${inv.body.token}`);
    expect(preview.body).toMatchObject({ kind: "signup", valid: true });
    const luis = await srv.register("luis@panko.test", { inviteToken: inv.body.token });
    expect(luis.capabilities.ai).toMatchObject({ enabled: false, reason: "disabled_by_default" });
    expect((await srv.req("POST", "/v1/auth/register", { body: { email: "z@panko.test", password: PASSWORD, name: "Z", device: { name: "d", platform: "ios" }, inviteToken: inv.body.token } })).body.error.code).toBe("invite_used_up");
    expect((await srv.req("GET", "/v1/admin/users", { token: luis.token })).status).toBe(403);
    const sse = await srv.fetch(new Request("http://localhost:8080/v1/events", { headers: { Authorization: `Bearer ${luis.token}` } }));
    const reader = sse.body!.getReader();
    await reader.read();
    const p = await srv.req("PATCH", `/v1/admin/users/${luis.user.id}`, { token: admin.token, body: { aiAccess: "allow", aiDailyLimit: 3 } });
    expect(p.body).toMatchObject({ aiAccess: "allow", aiEffective: true, aiDailyLimit: 3 });
    expect(new TextDecoder().decode((await reader.read()).value)).toContain("event: capabilities");
    const caps = await srv.req("GET", "/v1/me/capabilities", { token: luis.token });
    expect(caps.body.ai).toMatchObject({ enabled: true, kinds: { text: true, image: true }, quota: { ai: { limit: 3, used: 0, remaining: 3 } } });
    const deny = await srv.req("PATCH", `/v1/admin/users/${luis.user.id}`, { token: admin.token, body: { aiAccess: "deny" } });
    expect(deny.body.aiEffective).toBe(false);
    expect((await srv.req("GET", "/v1/me/capabilities", { token: luis.token })).body.ai.reason).toBe("denied_by_admin");
    const list = await srv.req("GET", "/v1/admin/users?q=luis", { token: admin.token });
    expect(list.body.items.map((u: any) => u.email)).toEqual(["luis@panko.test"]);
    const link = await srv.req("POST", `/v1/admin/users/${luis.user.id}/password-reset-link`, { token: admin.token });
    expect(link.body.url).toContain("/reset-password?token=pk_e_");
    await srv.req("PATCH", `/v1/admin/users/${luis.user.id}`, { token: admin.token, body: { disabled: true } });
    expect((await srv.req("GET", "/v1/me", { token: luis.token })).body.error.code).toBe("account_disabled");
    expect((await srv.req("POST", "/v1/auth/login", { body: { email: "luis@panko.test", password: PASSWORD, device: { name: "d", platform: "ios" } } })).body.error.code).toBe("account_disabled");
    const self = await srv.req("PATCH", `/v1/admin/users/${admin.user.id}`, { token: admin.token, body: { disabled: true } });
    expect(self.status).toBe(409);
    const stats = await srv.req("GET", "/v1/admin/stats", { token: admin.token });
    expect(stats.body).toMatchObject({ users: 2, spaces: 2, records: 0, importsToday: 0 });
    await reader.cancel();
  });

  test("space export", async () => {
    srv = makeServer();
    const ana = await srv.register("ana@panko.test");
    const ps = ana.user.personalSpaceId;
    const img = pngBytes(3);
    const hash = sha256(img);
    await srv.req("PUT", `/v1/spaces/${ps}/blobs/${hash}`, { token: ana.token, raw: img, headers: { "Content-Type": "image/png" } });
    const t = `${Date.now()}-0000-aaaaaaaaaaaaaaaa`;
    const ch = recipeChange(RID, "Gazpacho", t);
    (ch.fields as Record<string, unknown>).images = { v: [{ hash }], t };
    const pushed = await srv.req("POST", `/v1/spaces/${ps}/sync`, { token: ana.token, body: { cursor: 0, epoch: null, changes: [ch] } });
    expect(pushed.body.rejected).toEqual([]);
    const res = await srv.fetch(new Request("http://localhost:8080/v1/me/export", { headers: { Authorization: `Bearer ${ana.token}` } }));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Disposition")).toMatch(/filename="panko-\d{4}-\d{2}-\d{2}\.panko"/);
    const file = await readPankoFile(new Uint8Array(await res.arrayBuffer()));
    expect(file.archive).toBe(true);
    expect(validators.pankoExport(file.document)).toBe(true);
    const doc = file.document as { records: Record<string, Record<string, unknown>[]> };
    expect(doc.records.recipe![0]).toMatchObject({ id: RID, title: "Gazpacho", deleted: false });
    expect([...file.photos.keys()]).toEqual([hash]);
  });
});

void T0;
