/** Silent APNs push (AR §7.2) against a fake HTTP/2 transport: no network. */
import { afterEach, describe, expect, test } from "bun:test";
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ApnsRequest, ApnsResponse, ApnsTransport } from "../src/push";
import { makeServer, type TestServer } from "./helpers";

const keyDir = mkdtempSync(join(tmpdir(), "panko-apns-"));
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const KEY_FILE = join(keyDir, "AuthKey_TEST.p8");
writeFileSync(KEY_FILE, privateKey.export({ type: "pkcs8", format: "pem" }));
const APNS_ENV = { APNS_KEY_FILE: KEY_FILE, APNS_KEY_ID: "KEYID00000", APNS_TEAM_ID: "TEAMID0000", APNS_TOPIC: "com.example.panko" };

class FakeTransport implements ApnsTransport {
  sent: ApnsRequest[] = [];
  replies: ApnsResponse[] = [];
  closed = false;
  async send(r: ApnsRequest) {
    this.sent.push(r);
    return this.replies.shift() ?? { status: 200, body: "" };
  }
  close() {
    this.closed = true;
  }
}

const change = (title: string) => {
  const t = `${Date.now()}-0000-aaaaaaaaaaaaaaaa`;
  return { type: "recipe", id: crypto.randomUUID(), fields: { title: { v: title, t }, createdAt: { v: 1764900000000, t }, deleted: { v: false, t } } };
};

let srv: TestServer | null = null;
afterEach(() => {
  srv?.close();
  srv = null;
});

async function setup(env: Record<string, string> = APNS_ENV) {
  const transport = new FakeTransport();
  srv = makeServer(env, { apnsTransport: transport });
  const a = await srv.register("ana@example.com"); // device A: makes the changes
  const b = await srv.login("ana@example.com"); // device B: closed app with push
  const space = a.user.personalSpaceId as string;
  const sync = async (token: string, ...changes: unknown[]) => {
    const r = await srv!.req("POST", `/v1/spaces/${space}/sync`, { token, body: { cursor: 0, epoch: null, changes } });
    expect(r.status).toBe(200);
  };
  const register = async (token: string, body: Record<string, unknown>) =>
    expect((await srv!.req("PUT", "/v1/me/devices/current/push", { token, body: { provider: "apns", ...body } })).status).toBe(204);
  return { srv, transport, a, b, space, sync, register };
}

describe("APNs", () => {
  test("capabilities report APNs only when configured", async () => {
    const off = await setup({});
    expect(off.a.capabilities.push.apns).toBe(false);
    await off.register(off.b.token, { token: "tok-b", environment: "sandbox" });
    await off.sync(off.a.token, change("x"));
    await off.srv.services.push.flush();
    expect(off.transport.sent).toHaveLength(0);
    off.srv.close();
    srv = null;
    srv = makeServer({ ...APNS_ENV, APNS_KEY_FILE: join(keyDir, "missing.p8") }, { apnsTransport: new FakeTransport() });
    expect((await srv.register("luis@example.com")).capabilities.push.apns).toBe(false);
    srv.close();
    srv = null;
    const on = await setup();
    expect(on.a.capabilities.push.apns).toBe(true);
  });

  test("a burst of edits is one silent push to the other devices, signed with ES256", async () => {
    const { srv, transport, a, b, space, sync, register } = await setup();
    await register(a.token, { token: "tok-a", environment: "production", topic: "com.example.panko" });
    await register(b.token, { token: "tok-b", environment: "sandbox", topic: "com.example.panko" });
    await sync(a.token, change("1"));
    await sync(a.token, change("2"), change("3"));
    expect(srv.services.push.pendingDevices()).toEqual([b.device.id]);
    await srv.services.push.flush();
    expect(transport.sent).toHaveLength(1);
    const r = transport.sent[0]!;
    expect(r.host).toBe("api.sandbox.push.apple.com");
    expect(r.path).toBe("/3/device/tok-b");
    expect(r.headers).toMatchObject({ "apns-push-type": "background", "apns-priority": "5", "apns-topic": "com.example.panko", "apns-collapse-id": space });
    expect(JSON.parse(r.body)).toEqual({ aps: { "content-available": 1 }, t: "sync", s: space, q: 3 });
    const [head, claims, sig] = r.headers.authorization!.replace("bearer ", "").split(".");
    expect(JSON.parse(Buffer.from(head!, "base64url").toString())).toEqual({ alg: "ES256", kid: "KEYID00000" });
    expect(JSON.parse(Buffer.from(claims!, "base64url").toString()).iss).toBe("TEAMID0000");
    const ok = verify("sha256", Buffer.from(`${head}.${claims}`), { key: createPublicKey(publicKey.export({ type: "spki", format: "pem" })), dsaEncoding: "ieee-p1363" }, Buffer.from(sig!, "base64url"));
    expect(ok).toBe(true);
    // Production registrations without a topic use APNS_TOPIC.
    await register(b.token, { token: "tok-b2", environment: "production" });
    await sync(a.token, change("4"));
    await srv.services.push.flush();
    expect(transport.sent[1]).toMatchObject({ host: "api.push.apple.com", path: "/3/device/tok-b2", headers: { "apns-topic": "com.example.panko" } });
  });

  test("no push while the device has an open event stream", async () => {
    const { srv, transport, a, b, sync, register } = await setup();
    await register(b.token, { token: "tok-b", environment: "sandbox" });
    srv.services.events.open(b.user.id, b.device.id, {});
    await sync(a.token, change("x"));
    await srv.services.push.flush();
    expect(transport.sent).toHaveLength(0);
  });

  test("410 and BadDeviceToken forget the registration", async () => {
    const { srv, transport, a, b, sync, register } = await setup();
    const pushOf = async (token: string) => (await srv.req("GET", "/v1/me/devices", { token })).body.items.find((d: any) => d.current).push;
    await register(b.token, { token: "tok-b", environment: "sandbox" });
    transport.replies.push({ status: 410, body: JSON.stringify({ reason: "Unregistered" }) });
    await sync(a.token, change("x"));
    await srv.services.push.flush();
    expect(await pushOf(b.token)).toBeNull();
    await sync(a.token, change("y"));
    await srv.services.push.flush();
    expect(transport.sent).toHaveLength(1);

    await register(b.token, { token: "tok-c", environment: "sandbox" });
    transport.replies.push({ status: 400, body: JSON.stringify({ reason: "BadDeviceToken" }) });
    await sync(a.token, change("z"));
    await srv.services.push.flush();
    expect(await pushOf(b.token)).toBeNull();
  });

  test("an expired provider token is renewed and retried once", async () => {
    const s = await setup();
    await s.register(s.b.token, { token: "tok-b", environment: "sandbox" });
    s.transport.replies.push({ status: 403, body: JSON.stringify({ reason: "ExpiredProviderToken" }) });
    await s.sync(s.a.token, change("x"));
    await s.srv.services.push.flush();
    expect(s.transport.sent).toHaveLength(2);
    s.srv.close();
    expect(s.transport.closed).toBe(true);
    srv = null;
  });
});

process.on("exit", () => rmSync(keyDir, { recursive: true, force: true }));
