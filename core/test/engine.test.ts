import { describe, expect, test } from "bun:test";
import { Hlc, SyncEngine, SyncHttpError, type LocalRecord } from "../src/sync/index";
import { FakeSyncServer, MemoryLocalStore } from "../src/testing/index";

const BASE = 1764900000000;

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Replica {
  name: string;
  store: MemoryLocalStore;
  engine: SyncEngine;
  skew: number;
}

function setup(skews: number[]) {
  let now = BASE;
  const server = new FakeSyncServer({ now: () => now });
  const user = "00000000-0000-4000-8000-0000000000aa";
  server.asUser(user);
  const space = server.createSpace({ members: { [user]: "owner" }, personalOf: user });
  const replicas: Replica[] = skews.map((skew, i) => {
    const store = new MemoryLocalStore();
    const node = (i + 10).toString(16).repeat(16).slice(0, 16);
    const engine = new SyncEngine({ store, transport: server, clock: new Hlc(node), now: () => now + skew });
    return { name: `R${i}`, store, engine, skew };
  });
  return { server, space, replicas, tick: (ms: number) => (now += ms), getNow: () => now };
}

async function edit(r: Replica, space: string, id: string, values: Record<string, unknown>) {
  const t = r.engine.stamp();
  const cur = r.store.get(space, "recipe", id);
  r.store.put(space, SyncEngine.applyEdit(cur, "recipe", id, values, t));
}

const ids = Array.from({ length: 12 }, (_, i) => `0b9f6a3e-2c1d-4e5f-8a7b-${String(i).padStart(12, "0")}`);

describe("SyncEngine + FakeSyncServer", () => {
  test("convergence: 3 replicas, 1000 operations, ±10 min skew, partitions", async () => {
    const { server, space, replicas, tick } = setup([0, 10 * 60_000, -10 * 60_000]);
    const rand = rng(42);
    const partitioned = new Set<number>();
    for (let op = 0; op < 1000; op++) {
      tick(Math.floor(rand() * 2000));
      const ri = Math.floor(rand() * replicas.length);
      const r = replicas[ri]!;
      const id = ids[Math.floor(rand() * ids.length)]!;
      const cur = r.store.get(space, "recipe", id);
      const x = rand();
      if (!cur) await edit(r, space, id, { title: `T${op}`, createdAt: BASE, deleted: false });
      else if (x < 0.4) await edit(r, space, id, { title: `T${op}-${r.name}` });
      else if (x < 0.55) await edit(r, space, id, { rating: Math.floor(rand() * 6) });
      else if (x < 0.7) await edit(r, space, id, { isFavorite: rand() < 0.5 });
      else if (x < 0.8) await edit(r, space, id, { deleted: rand() < 0.5 });
      else if (x < 0.9) await edit(r, space, id, { ingredients: [{ name: null, items: [{ text: `${op} g de harina`, quantity: op, quantityMax: null, unit: "g", name: "harina" }] }] });
      // Partitions: a replica stops syncing for a while.
      if (rand() < 0.02) partitioned.add(ri);
      if (rand() < 0.05) partitioned.delete(ri);
      if (!partitioned.has(ri) && rand() < 0.3) {
        const res = await r.engine.syncSpace(space);
        expect(res.status).toBe("ok");
      }
    }
    for (let round = 0; round < 2; round++) for (const r of replicas) expect((await r.engine.syncSpace(space)).status).toBe("ok");

    const serverState = Object.fromEntries(server.records(space).map((rec) => [rec.id, rec.fields]));
    for (const r of replicas) {
      const local = Object.fromEntries((await r.store.allRecords(space)).map((rec: LocalRecord) => [rec.id, rec.fields]));
      expect(local).toEqual(serverState);
      expect((await r.store.dirtyRecords(space, 10)).length).toBe(0);
    }
    // No HLC accepted by the server is more than maxSkew ahead of its clock.
    for (const rec of server.records(space)) for (const f of Object.values(rec.fields)) expect(Number(f.t.slice(0, 13))).toBeLessThanOrEqual(BASE + 1000 * 2000 + 300_000);
  });

  test("clock_skew: re-stamps and uploads", async () => {
    const { server, space, replicas } = setup([20 * 60_000]);
    const r = replicas[0]!;
    await edit(r, space, ids[0]!, { title: "Futuro", createdAt: BASE, deleted: false });
    const res = await r.engine.syncSpace(space);
    expect(res.status).toBe("ok");
    expect(res.rejected.map((j) => j.reason)).toContain("clock_skew");
    expect(server.values(space, "recipe").map((v) => v.title)).toEqual(["Futuro"]);
    expect(r.engine.clockOffsetMs).toBeLessThan(-60_000);
  });

  test("invalid_record: stores syncIssue and does not retry in a loop", async () => {
    const { server, space, replicas } = setup([0]);
    const r = replicas[0]!;
    await edit(r, space, ids[0]!, { title: "Ok", createdAt: BASE, deleted: false });
    await r.engine.syncSpace(space);
    await edit(r, space, ids[0]!, { rating: 9 });
    const res = await r.engine.syncSpace(space);
    expect(res.status).toBe("ok");
    const local = r.store.get(space, "recipe", ids[0]!)!;
    expect(local.syncIssue?.reason).toBe("invalid_record");
    expect(local.dirty).toEqual([]);
    expect(server.record(space, "recipe", ids[0]!)!.fields.rating!.v).toBe(0);
  });

  test("incomplete_record: uploads the full record", async () => {
    const { server, space, replicas } = setup([0]);
    const r = replicas[0]!;
    await edit(r, space, ids[0]!, { title: "Completa", createdAt: BASE, deleted: false });
    // The dirty state of title/createdAt is lost (simulates a record the server does not have).
    const rec = r.store.get(space, "recipe", ids[0]!)!;
    r.store.put(space, { ...rec, dirty: ["deleted"] });
    expect((await r.engine.syncSpace(space)).status).toBe("ok");
    expect(server.values(space, "recipe").map((v) => v.title)).toEqual(["Completa"]);
  });

  test("epoch_mismatch and cursor_ahead → upload everything (nothing is lost)", async () => {
    const { server, space, replicas } = setup([0, 0]);
    const [a, b] = replicas as [Replica, Replica];
    await edit(a, space, ids[0]!, { title: "A", createdAt: BASE, deleted: false });
    await a.engine.syncSpace(space);
    const snap = server.snapshot(space);
    await edit(a, space, ids[1]!, { title: "B", createdAt: BASE, deleted: false });
    await a.engine.syncSpace(space);
    server.restore(space, snap); // old backup: a has its cursor ahead
    expect((await a.engine.syncSpace(space)).status).toBe("ok");
    expect(server.values(space, "recipe").map((v) => v.title).sort()).toEqual(["A", "B"]);

    server.resetEpoch(space); // empty server with a new epoch
    expect((await a.engine.syncSpace(space)).status).toBe("ok");
    expect(server.values(space, "recipe").map((v) => v.title).sort()).toEqual(["A", "B"]);
    expect((await b.engine.syncSpace(space)).status).toBe("ok");
    expect(b.store.values(space, "recipe").map((v) => v.title)).toEqual(["A", "B"]);
  });

  test("cursor_expired → reconcile: deletes purged tombstones, keeps dirty data", async () => {
    const { server, space, replicas, tick, getNow } = setup([0, 0]);
    const [a, b] = replicas as [Replica, Replica];
    await edit(a, space, ids[0]!, { title: "Se borra", createdAt: BASE, deleted: false });
    await edit(a, space, ids[1]!, { title: "Queda", createdAt: BASE, deleted: false });
    await a.engine.syncSpace(space);
    await b.engine.syncSpace(space);
    await edit(a, space, ids[0]!, { deleted: true });
    await edit(a, space, ids[2]!, { title: "Nueva", createdAt: BASE, deleted: false });
    await a.engine.syncSpace(space);
    tick(91 * 86_400_000);
    expect(server.purgeTombstones(space, getNow() - 90 * 86_400_000)).toBe(1);
    await edit(b, space, ids[3]!, { title: "Offline", createdAt: BASE, deleted: false });
    expect((await b.engine.syncSpace(space)).status).toBe("ok");
    expect(b.store.get(space, "recipe", ids[0]!)).toBeNull();
    expect(b.store.values(space, "recipe").map((v) => v.title).sort()).toEqual(["Nueva", "Offline", "Queda"]);
    expect(server.values(space, "recipe").map((v) => v.title).sort()).toEqual(["Nueva", "Offline", "Queda"]);
  });

  test("viewer: 403 forbidden → read-only without losing local data", async () => {
    const { server, space, replicas } = setup([0]);
    const r = replicas[0]!;
    server.setRole(space, "00000000-0000-4000-8000-0000000000aa", "viewer");
    server.write(space, "recipe", ids[0]!, { title: "Del servidor", createdAt: BASE, deleted: false });
    await edit(r, space, ids[1]!, { title: "Local", createdAt: BASE, deleted: false });
    const res = await r.engine.syncSpace(space);
    expect(res.status).toBe("read_only");
    expect(r.store.values(space, "recipe").map((v) => v.title).sort()).toEqual(["Del servidor", "Local"]);
  });

  test("401 device_revoked and 404 space_not_found", async () => {
    const { server, space, replicas } = setup([0]);
    const r = replicas[0]!;
    server.failNext = new SyncHttpError(401, "device_revoked");
    expect((await r.engine.syncSpace(space)).status).toBe("device_revoked");
    server.setRole(space, "00000000-0000-4000-8000-0000000000aa", null);
    expect((await r.engine.syncSpace(space)).status).toBe("space_gone");
  });

  test("blobs: uploaded before the record that references them", async () => {
    const { server, space, replicas } = setup([0]);
    const r = replicas[0]!;
    const hash = "a".repeat(64);
    r.store.blobs.set(hash, { bytes: new Uint8Array([1, 2, 3]), contentType: "image/jpeg" });
    await edit(r, space, ids[0]!, { title: "Con foto", createdAt: BASE, deleted: false, images: [{ hash }] });
    expect((await r.engine.syncSpace(space)).status).toBe("ok");
    expect(server.blobHashes(space)).toEqual([hash]);
  });

  test("a concurrent local edit during sync is not lost (dirty with a new HLC)", async () => {
    const { server, space, replicas } = setup([0]);
    const r = replicas[0]!;
    await edit(r, space, ids[0]!, { title: "Uno", createdAt: BASE, deleted: false });
    const orig = server.sync.bind(server);
    let injected = false;
    server.sync = async (s, body) => {
      if (!injected) {
        injected = true;
        await edit(r, space, ids[0]!, { title: "Dos" });
      }
      return orig(s, body);
    };
    expect((await r.engine.syncSpace(space)).status).toBe("ok");
    expect(server.values(space, "recipe").map((v) => v.title)).toEqual(["Dos"]);
    expect(r.store.get(space, "recipe", ids[0]!)!.dirty).toEqual([]);
  });
});
