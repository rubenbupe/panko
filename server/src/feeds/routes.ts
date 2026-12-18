/** Discover routes (AR §6.9): resolve a feed, a space's items, preview and "Save to recipes". */
import { Hono } from "hono";
import type { RouteModule } from "../app";
import { body, requireAuth, uuidParam, type AppEnv } from "../http";
import type { ImportService } from "../import/pipeline";
import type { Services } from "../services";
import { msg } from "../i18n";
import { HttpError } from "../util";
import { FeedService, type ItemStateFilter } from "./service";

const STATES: ItemStateFilter[] = ["unread", "saved", "hidden", "all"];

export function createFeedService(s: Services, opts: ConstructorParameters<typeof FeedService>[1] = {}): FeedService {
  return new FeedService(s, opts);
}

/** Discover module. `imports` is used for "Save to recipes" (URL import with `save`). */
export function feedModule(feeds: FeedService, imports: ImportService): RouteModule {
  return (app, s) => {
    imports.onFinish((job, input) => {
      if (job.status === "done" && typeof input.feedItemId === "string" && (job.result as { recipeId?: string | null } | null)?.recipeId) {
        const row = s.db.query<{ user_id: string }, [string]>("SELECT user_id FROM import_jobs WHERE id = ?1").get(job.id);
        if (row) feeds.markSaved(row.user_id, input.feedItemId);
      }
    });
    if (!s.config.disableTimers) {
      let busy = false;
      const t = setInterval(() => {
        if (busy) return;
        busy = true;
        feeds
          .tick()
          .catch((e) => s.log.error("feed polling", e))
          .finally(() => (busy = false));
      }, 60_000);
      s.hooks.onClose.push(() => {
        clearInterval(t);
        feeds.stop();
      });
    }

    const r = new Hono<AppEnv>();

    r.post("/feeds/resolve", requireAuth, async (c) => {
      const u = c.get("auth").user;
      s.limiter.hit(`feeds-resolve:${u.id}`, 60, 3_600_000);
      const b = await body<{ url: string }>(c, { type: "object", required: ["url"], additionalProperties: false, properties: { url: { type: "string", minLength: 1, maxLength: 2000 } } });
      const res = await feeds.resolve(b.url);
      const preview = res.feed.items
        .filter((i) => i.title || i.link)
        .sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0))
        .slice(0, 3)
        .map((i) => ({ id: null, feedId: null, sourceId: null, title: i.title, summary: i.summary, url: i.link, imageUrl: i.imageUrl, publishedAt: i.publishedAt, state: { read: false, saved: false, hidden: false } }));
      return c.json({ feedUrl: res.feedUrl, title: res.title, siteUrl: res.siteUrl, iconUrl: res.iconUrl, preview });
    });

    r.get("/spaces/:id/feed-items", requireAuth, (c) => {
      const u = c.get("auth").user;
      const spaceId = uuidParam(c.req.param("id"), "space_not_found");
      s.accounts.requireRole(spaceId, u.id, "viewer");
      const state = c.req.query("state");
      if (state && !STATES.includes(state as ItemStateFilter)) throw new HttpError(400, "invalid_request", msg("invalid_state"));
      const feedId = c.req.query("feedId");
      const limit = Number(c.req.query("limit") ?? 50);
      return c.json(
        feeds.listItems(u, spaceId, {
          feedId: feedId ? uuidParam(feedId) : null,
          state: (state as ItemStateFilter | undefined) ?? "visible",
          cursor: c.req.query("cursor") || null,
          limit: Number.isFinite(limit) ? limit : 50,
        }),
      );
    });

    r.get("/feed-items/:itemId/preview", requireAuth, async (c) => {
      const u = c.get("auth").user;
      s.limiter.hit(`feeds-preview:${u.id}`, 600, 3_600_000);
      return c.json(await feeds.preview(u, uuidParam(c.req.param("itemId"))));
    });

    // "Save to recipes": import of the item's URL with the normal pipeline; once it finishes with the recipe
    // saved, the item is marked as saved and read (feedItemState in the personal space).
    r.post("/feed-items/:itemId/import", requireAuth, async (c) => {
      const u = c.get("auth").user;
      s.limiter.hit(`imports:${u.id}`, 120, 3_600_000);
      const item = feeds.itemFor(u, uuidParam(c.req.param("itemId")));
      if (!item.url) throw new HttpError(422, "not_a_recipe", msg("item_without_link"));
      const b = await body<{ spaceId?: string; locale?: string; units?: "metric" | "imperial"; save?: boolean; ai?: boolean; collectionIds?: string[] }>(c, {
        type: "object",
        additionalProperties: false,
        properties: {
          spaceId: { type: "string", pattern: "^[0-9a-f-]{36}$" },
          locale: { type: "string", minLength: 2, maxLength: 35 },
          units: { enum: ["metric", "imperial"] },
          save: { type: "boolean" },
          ai: { type: "boolean" },
          collectionIds: { type: "array", maxItems: 50, items: { type: "string", pattern: "^[0-9a-f-]{36}$" } },
        },
      });
      const spaceId = b.spaceId ?? item.spaceIds[0]!;
      const idem = c.req.header("idempotency-key")?.slice(0, 200) ?? null;
      const res = await imports.create(
        u,
        {
          spaceId,
          locale: b.locale,
          units: b.units,
          input: { kind: "url", url: item.url },
          options: { save: b.save !== false, ai: b.ai !== false },
          collectionIds: b.collectionIds,
          feedItemId: item.id,
        },
        idem,
      );
      return c.json(res.job, res.status as 202);
    });

    app.route("/v1", r);
  };
}
