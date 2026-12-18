import { afterEach, describe, expect, test } from "bun:test";
import { seedDev, SEED_PASSWORD } from "../src/seed";
import { makeServer, type TestServer } from "./helpers";

let srv: TestServer;
afterEach(() => srv?.close());

describe("seed-dev", () => {
  test("creates users, shared space and recipes; idempotent; users can log in", async () => {
    srv = makeServer();
    const r = await seedDev(srv.services);
    expect(r.users.map((u) => u.email)).toEqual(["admin@panko.test", "ana@panko.test", "luis@panko.test"]);
    await seedDev(srv.services);
    const ana = await srv.login("ana@panko.test", SEED_PASSWORD);
    expect(ana.capabilities.ai.reason).toBe("not_configured");
    expect(ana.spaces.map((s: any) => s.role).sort()).toEqual(["owner", "owner"]);
    const shared = ana.spaces.find((s: any) => s.kind === "shared");
    const pull = await srv.req("POST", `/v1/spaces/${shared.id}/sync`, { token: ana.token, body: { cursor: 0, epoch: null, changes: [] } });
    expect(pull.body.changes.filter((c: any) => c.type === "recipe")).toHaveLength(3);
    const luis = await srv.login("luis@panko.test", SEED_PASSWORD);
    expect(luis.spaces.find((s: any) => s.kind === "shared").role).toBe("editor");
    const admin = await srv.login("admin@panko.test", SEED_PASSWORD);
    expect(admin.user.isAdmin).toBe(true);
  });

  test("refuses with a public PUBLIC_URL", async () => {
    srv = makeServer({ PUBLIC_URL: "https://panko.example.com" });
    await expect(seedDev(srv.services)).rejects.toThrow("seed-dev solo con PUBLIC_URL local");
  });
});
