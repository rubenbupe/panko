import { describe, expect, test } from "bun:test";
import {
  Hlc,
  HLC_ZERO,
  compareHlc,
  feedItemId,
  feedItemStateId,
  hlcFromMs,
  isHlc,
  mergeRecord,
  uuidv5,
  NS_PANKO,
} from "../src/sync/index";
import { builtinMealSectionId } from "../src/domain/meal-sections";
import { FakeSyncServer } from "../src/testing/index";
import { expectSubset, subsetDiff, vector } from "./helpers";

describe("hlc.json", () => {
  const v = vector("hlc.json");
  test("clock", () => {
    for (const c of v.clock) {
      const clock = new Hlc(c.node, c.initial);
      for (const s of c.steps) {
        if (s.op === "now") expect([c.name, clock.now(s.pt)]).toEqual([c.name, s.expect]);
        else clock.observe(s.hlc);
        expect([c.name, clock.current()]).toEqual([c.name, s.state]);
      }
    }
  });
  test("compare/parse/fromMs/zero", () => {
    for (const c of v.compare) expect(compareHlc(c.a, c.b)).toBe(c.expect);
    for (const s of v.parse.valid) expect(isHlc(s)).toBe(true);
    for (const s of v.parse.invalid) expect([s, isHlc(s)]).toEqual([s, false]);
    for (const c of v.fromMs) expect(hlcFromMs(c.ms, c.node)).toBe(c.expect);
    expect(HLC_ZERO).toBe(v.zero);
  });
});

test("ids.json", () => {
  const v = vector("ids.json");
  expect(NS_PANKO).toBe(v.namespace);
  for (const c of v.cases) {
    const got =
      c.fn === "feedItemStateId" ? feedItemStateId(c.itemId) : c.fn === "mealSectionId" ? builtinMealSectionId(c.key) : c.fn === "feedItemId" ? feedItemId(c.sourceId, c.guid) : uuidv5(c.namespace ?? NS_PANKO, c.name);
    expect([c, got]).toEqual([c, c.expect]);
  }
});

test("merge.json", () => {
  for (const c of vector("merge.json").cases) {
    const got = mergeRecord(c.local, c.localDirty, c.remote);
    expect([c.name, got]).toEqual([c.name, c.expect]);
  }
});

describe("sync-server.json (FakeSyncServer)", () => {
  const v = vector("sync-server.json");
  for (const sc of v.scenarios) {
    test(sc.name, () => {
      const server = new FakeSyncServer({ now: () => v.serverNow, maxSkewMs: v.maxSkewMs });
      const user = "00000000-0000-4000-8000-0000000000aa";
      server.asUser(user);
      const space = server.createSpace({ members: { [user]: "editor" } });
      let epoch: string | null = null;
      for (const [i, step] of sc.steps.entries()) {
        const req = JSON.parse(JSON.stringify(step.request).replaceAll('"$epoch"', JSON.stringify(epoch)));
        const res = server.handle(space, req);
        const label = `${sc.name} paso ${i}`;
        if (step.expectError) {
          expect([label, res.status, (res.body as any).error?.code]).toEqual([label, step.expectError.status, step.expectError.code]);
          continue;
        }
        expect([label, res.status, res.status === 200 ? null : res.body]).toEqual([label, 200, null]);
        const body = res.body as any;
        epoch = body.epoch;
        const { changes, changeIds, ...rest } = step.expect;
        expectSubset(body, rest, label);
        if (changeIds) expect([label, body.changes.map((c: any) => c.id)]).toEqual([label, changeIds]);
        if (changes) {
          expect([label, body.changes.length]).toEqual([label, changes.length]);
          changes.forEach((ec: any, j: number) => {
            const { fieldsInclude, ...base } = ec;
            const diff = [...subsetDiff(body.changes[j], base), ...(fieldsInclude ? subsetDiff(body.changes[j].fields, fieldsInclude) : [])];
            expect([label, j, diff]).toEqual([label, j, []]);
          });
        }
      }
    });
  }
});
