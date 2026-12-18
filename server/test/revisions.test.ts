/** Edit history of recipes: recording on sync, coalescing, restores, reconstruction and the read API. */
import { afterEach, describe, expect, test } from "bun:test";
import { formatHlc, uuidv7 } from "@panko/core/sync";
import { makeServer, type Session, type TestServer } from "./helpers";

const MIN = 60_000;
let srv: TestServer;
afterEach(() => srv?.close());

/** Server clock + HLC source that move together (HLC walls never run ahead of the server: no clock_skew). */
function clock(start: number) {
  let t = start;
  let counter = 0;
  return {
    get now() {
      return t;
    },
    set(v: number) {
      t = v;
      srv.setNow(t);
    },
    advance(ms: number) {
      this.set(t + ms);
    },
    hlc: () => formatHlc(t, counter++, "aaaaaaaaaaaaaaaa"),
  };
}
type Clock = ReturnType<typeof clock>;

async function push(c: Clock, s: Session, space: string, id: string, values: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  const fields: Record<string, { v: unknown; t: string }> = {};
  for (const [k, v] of Object.entries(values)) fields[k] = { v, t: c.hlc() };
  const r = await srv.req("POST", `/v1/spaces/${space}/sync`, { token: s.token, body: { cursor: 0, epoch: null, changes: [{ type: "recipe", id, fields, ...extra }] } });
  expect(r.status).toBe(200);
  expect(r.body.rejected).toEqual([]);
  return r.body;
}

const base = (space: string, id: string) => `/v1/spaces/${space}/records/recipe/${id}/revisions`;

async function list(s: Session, space: string, id: string, q = "") {
  const r = await srv.req("GET", `${base(space, id)}${q}`, { token: s.token });
  expect(r.status).toBe(200);
  return r.body as { revisions: any[]; nextCursor: string | null };
}

async function detail(s: Session, space: string, id: string, rev: string) {
  const r = await srv.req("GET", `${base(space, id)}/${rev}`, { token: s.token });
  expect(r.status).toBe(200);
  return r.body as { revision: any; before: any; after: any; fields: any };
}

async function setup() {
  srv = makeServer();
  const c = clock(Date.now() - 400 * 86_400_000);
  c.set(c.now);
  const ana = await srv.register("ana@panko.test", { name: "Ana" });
  return { c, ana, space: ana.user.personalSpaceId as string };
}

describe("recipe revisions", () => {
  test("creation, update, ignored and no-op writes, shapes", async () => {
    const { c, ana, space } = await setup();
    const id = uuidv7(c.now);
    await push(c, ana, space, id, { title: "Tortilla", createdAt: c.now, deleted: false, notes: "" });
    let page = await list(ana, space, id);
    expect(page.revisions).toHaveLength(1);
    const created = page.revisions[0];
    expect(created).toMatchObject({
      createdAt: c.now,
      updatedAt: c.now,
      user: { id: ana.user.id, name: "Ana" },
      device: { id: ana.device.id, name: "Test" },
      changed: ["created"],
      restoredFrom: null,
    });
    const cd = await detail(ana, space, id, created.id);
    expect(cd.fields).toMatchObject({ title: "Tortilla", notes: "", ingredients: [], rating: 0 });
    for (const hidden of ["deleted", "isFavorite", "createdAt"]) expect(hidden in cd.fields).toBe(false);

    c.advance(30 * MIN);
    // View state and no-op writes (same value, newer clock) do not create revisions.
    await push(c, ana, space, id, { isFavorite: true, title: "Tortilla" });
    expect((await list(ana, space, id)).revisions).toHaveLength(1);

    await push(c, ana, space, id, { title: "Tortilla de patatas", rating: 4 });
    page = await list(ana, space, id);
    expect(page.revisions).toHaveLength(2);
    const edit = page.revisions[0];
    expect([...edit.changed].sort()).toEqual(["rating", "title"]);
    const d = await detail(ana, space, id, edit.id);
    expect(d.revision).toEqual(edit);
    expect(d.before).toEqual({ title: "Tortilla", rating: 0 });
    expect(d.after).toEqual({ title: "Tortilla de patatas", rating: 4 });
    expect(d.fields).toMatchObject({ title: "Tortilla de patatas", rating: 4 });
  });

  test("coalesces edits by the same user within 10 minutes", async () => {
    const { c, ana, space } = await setup();
    const id = uuidv7(c.now);
    await push(c, ana, space, id, { title: "A", createdAt: c.now, deleted: false });
    c.advance(MIN);
    // Edits right after creation are not merged into the creation revision.
    await push(c, ana, space, id, { title: "B" });
    const t1 = c.now;
    c.advance(4 * MIN);
    await push(c, ana, space, id, { notes: "salt", title: "C" });
    c.advance(9 * MIN); // 9 min after the previous edit (13 after the first): still the same session.
    await push(c, ana, space, id, { title: "D" });
    let page = await list(ana, space, id);
    expect(page.revisions.map((r) => r.changed)).toEqual([["title", "notes"], ["created"]]);
    const merged = page.revisions[0];
    expect([merged.createdAt, merged.updatedAt]).toEqual([t1, c.now]);
    const d = await detail(ana, space, id, merged.id);
    expect(d.before).toEqual({ title: "A", notes: "" });
    expect(d.after).toEqual({ title: "D", notes: "salt" });
    c.advance(10 * MIN + 1);
    await push(c, ana, space, id, { title: "E" });
    page = await list(ana, space, id);
    expect(page.revisions).toHaveLength(3);
    expect((await detail(ana, space, id, page.revisions[0].id)).before).toEqual({ title: "D" });
  });

  test("does not coalesce across users", async () => {
    const { c, ana } = await setup();
    const sp = await srv.req("POST", "/v1/spaces", { token: ana.token, body: { name: "Familia" } });
    const inv = await srv.req("POST", `/v1/spaces/${sp.body.id}/invites`, { token: ana.token, body: { role: "editor" } });
    const luis = await srv.register("luis@panko.test", { name: "Luis", inviteToken: inv.body.token });
    const space = sp.body.id;
    const id = uuidv7(c.now);
    await push(c, ana, space, id, { title: "A", createdAt: c.now, deleted: false });
    c.advance(MIN);
    await push(c, ana, space, id, { title: "B" });
    c.advance(MIN);
    await push(c, luis, space, id, { title: "C" });
    c.advance(MIN);
    await push(c, ana, space, id, { title: "D" });
    const page = await list(luis, space, id);
    expect(page.revisions.map((r) => r.user.name)).toEqual(["Ana", "Luis", "Ana", "Ana"]);
    expect((await detail(ana, space, id, page.revisions[1].id)).before).toEqual({ title: "B" });
  });

  test("delete and restore from trash are lifecycle revisions", async () => {
    const { c, ana, space } = await setup();
    const id = uuidv7(c.now);
    await push(c, ana, space, id, { title: "A", createdAt: c.now, deleted: false });
    c.advance(MIN);
    await push(c, ana, space, id, { title: "B" });
    c.advance(MIN);
    await push(c, ana, space, id, { deleted: true });
    c.advance(MIN);
    await push(c, ana, space, id, { deleted: false });
    const page = await list(ana, space, id);
    expect(page.revisions.map((r) => r.changed)).toEqual([["restored"], ["deleted"], ["title"], ["created"]]);
    const del = await detail(ana, space, id, page.revisions[1].id);
    expect([del.before, del.after]).toEqual([{ deleted: false }, { deleted: true }]);
  });

  test("restoredFrom labels the restore, which is never coalesced", async () => {
    const { c, ana, space } = await setup();
    const id = uuidv7(c.now);
    await push(c, ana, space, id, { title: "Original", createdAt: c.now, deleted: false, notes: "n1" });
    c.advance(MIN);
    await push(c, ana, space, id, { title: "Changed", notes: "n2", rating: 3 });
    const [, created] = (await list(ana, space, id)).revisions;
    const old = await detail(ana, space, id, created.id);
    c.advance(MIN);
    await push(c, ana, space, id, old.fields, { restoredFrom: created.id });
    c.advance(MIN);
    await push(c, ana, space, id, { notes: "n3" });
    // Unknown revision id: the change is accepted, the label is dropped (so it is a plain edit, merged with n3).
    c.advance(MIN);
    await push(c, ana, space, id, { notes: "n4" }, { restoredFrom: uuidv7(c.now) });
    const page = await list(ana, space, id);
    expect(page.revisions.map((r) => [[...r.changed].sort(), r.restoredFrom])).toEqual([
      [["notes"], null],
      [["notes", "rating", "title"], created.id],
      [["notes", "rating", "title"], null],
      [["created"], null],
    ]);
    const restore = await detail(ana, space, id, page.revisions[1].id);
    expect((await detail(ana, space, id, page.revisions[0].id)).after).toEqual({ notes: "n4" });
    expect(restore.after).toEqual({ title: "Original", notes: "n1", rating: 0 });
    expect(restore.fields).toEqual(old.fields);
    // A push without restoredFrom stays valid (backward compatible) and an invalid one is a 400.
    const bad = await srv.req("POST", `/v1/spaces/${space}/sync`, {
      token: ana.token,
      body: { cursor: 0, epoch: null, changes: [{ type: "recipe", id, restoredFrom: "nope", fields: { notes: { v: "x", t: c.hlc() } } }] },
    });
    expect(bad.status).toBe(400);
  });

  test("reconstructs fields across snapshots", async () => {
    const { c, ana, space } = await setup();
    const id = uuidv7(c.now);
    await push(c, ana, space, id, { title: "v0", createdAt: c.now, deleted: false, notes: "" });
    const expected: Record<string, unknown>[] = [{ title: "v0", notes: "" }];
    for (let i = 1; i <= 24; i++) {
      c.advance(11 * MIN);
      const values: Record<string, unknown> = { title: `v${i}` };
      if (i % 3 === 0) values.notes = `note ${i}`;
      if (i === 7) values.ingredients = [{ name: null, items: [{ text: "2 eggs" }] }];
      await push(c, ana, space, id, values);
      expected.push({ ...expected[i - 1], ...values });
    }
    const all: any[] = [];
    let cursor: string | null = null;
    do {
      const page = await list(ana, space, id, `?limit=7${cursor ? `&cursor=${cursor}` : ""}`);
      all.push(...page.revisions);
      cursor = page.nextCursor;
    } while (cursor);
    expect(all).toHaveLength(25);
    all.reverse();
    for (let i = 0; i < all.length; i++) {
      const d = await detail(ana, space, id, all[i].id);
      expect(d.fields).toMatchObject(expected[i]!);
      if (i < 7) expect(d.fields.ingredients).toEqual([]);
    }
    const snaps = srv.services.db
      .query<{ n: number }, [string]>("SELECT COUNT(*) AS n FROM record_revisions WHERE record_id = ?1 AND snapshot IS NOT NULL")
      .get(id)!;
    expect(snaps.n).toBe(3); // revisions 1, 11 and 21
  });

  test("nothing is pruned: more than 100 revisions and over a year old are kept", async () => {
    const { c, ana, space } = await setup();
    const id = uuidv7(c.now);
    const first = c.now;
    await push(c, ana, space, id, { title: "t0", createdAt: c.now, deleted: false });
    for (let i = 1; i <= 104; i++) {
      c.advance(11 * MIN);
      await push(c, ana, space, id, { title: `t${i}` });
    }
    c.set(first + 400 * 86_400_000);
    await push(c, ana, space, id, { title: "late" });
    const n = srv.services.db.query<{ n: number }, [string]>("SELECT COUNT(*) AS n FROM record_revisions WHERE record_id = ?1").get(id)!.n;
    expect(n).toBe(106);
    const page = await list(ana, space, id, "?limit=100");
    expect(page.revisions).toHaveLength(100);
    const rest = await list(ana, space, id, `?limit=100&cursor=${page.nextCursor}`);
    expect(rest.revisions).toHaveLength(6);
    expect(rest.nextCursor).toBeNull();
    const oldest = rest.revisions[5];
    expect([oldest.createdAt, oldest.changed]).toEqual([first, ["created"]]);
    expect((await detail(ana, space, id, oldest.id)).fields.title).toBe("t0");
  });

  test("auth and not found", async () => {
    const { c, ana, space } = await setup();
    const id = uuidv7(c.now);
    await push(c, ana, space, id, { title: "A", createdAt: c.now, deleted: false });
    const rev = (await list(ana, space, id)).revisions[0].id;
    const eva = await srv.register("eva@panko.test").catch(async () => {
      const su = await srv.req("POST", "/v1/admin/signup-invites", { token: ana.token, body: {} });
      return srv.register("eva@panko.test", { inviteToken: su.body.token });
    });
    const url = base(space, id);
    expect((await srv.req("GET", url)).status).toBe(401);
    const other = await srv.req("GET", url, { token: eva.token });
    expect([other.status, other.body.error.code]).toEqual([404, "space_not_found"]);
    expect((await srv.req("GET", `${url}/${rev}`, { token: eva.token })).status).toBe(404);
    expect((await srv.req("GET", `${url}/${uuidv7(c.now)}`, { token: ana.token })).status).toBe(404);
    expect((await srv.req("GET", base(space, uuidv7(c.now)), { token: ana.token })).status).toBe(404);
    expect((await srv.req("GET", `/v1/spaces/${space}/records/tag/${id}/revisions`, { token: ana.token })).status).toBe(404);
    expect((await srv.req("GET", `${url}?cursor=garbage`, { token: ana.token })).status).toBe(400);
    // Read access (viewer) is enough.
    const sp = await srv.req("POST", "/v1/spaces", { token: ana.token, body: { name: "Familia" } });
    const sid = uuidv7(c.now);
    await push(c, ana, sp.body.id, sid, { title: "S", createdAt: c.now, deleted: false });
    const inv = await srv.req("POST", `/v1/spaces/${sp.body.id}/invites`, { token: ana.token, body: { role: "viewer" } });
    expect((await srv.req("POST", `/v1/invites/${inv.body.token}/accept`, { token: eva.token })).status).toBe(200);
    const viewer = await srv.req("GET", base(sp.body.id, sid), { token: eva.token });
    expect(viewer.status).toBe(200);
    expect(viewer.body.revisions[0].changed).toEqual(["created"]);
    // History goes away with the space.
    expect((await srv.req("DELETE", `/v1/spaces/${sp.body.id}`, { token: ana.token })).status).toBe(204);
    expect(srv.services.db.query("SELECT 1 FROM record_revisions WHERE space_id = ?1").get(sp.body.id)).toBeNull();
  });
});
