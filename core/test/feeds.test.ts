import { expect, test } from "bun:test";
import { discoverFeedLinks, parseFeed } from "../src/feeds/index";
import { feedItemId } from "../src/sync/ids";
import { fixture, sharedText } from "./helpers";

test("feeds.expected.json (RSS and Atom)", () => {
  const expected = fixture<Record<string, any>>("feeds.expected.json");
  for (const [file, exp] of Object.entries(expected)) {
    const feed = parseFeed(sharedText(`fixtures/${file}`))!;
    expect(feed.title).toBe(exp.title);
    expect(feed.siteUrl).toBe(exp.siteUrl);
    expect(feed.items.map(({ id, title, link, imageUrl, publishedAt }) => ({ id, title, link, imageUrl, publishedAt }))).toEqual(exp.items);
  }
});

test("discoverFeedLinks", () => {
  const html = `<html><head><link rel="alternate" type="application/rss+xml" href="/feed/"><link rel="alternate" type="text/html" href="/x"><link rel="alternate stylesheet" type="application/atom+xml" href="https://e.com/atom.xml"></head></html>`;
  expect(discoverFeedLinks(html, "https://www.e.com/blog/")).toEqual(["https://www.e.com/feed/", "https://e.com/atom.xml"]);
  expect(parseFeed("<html></html>")).toBeNull();
  expect(feedItemId("6f0b6c1e-7a52-4c1f-9a0d-3c2b8f1e5a10", "x")).toMatch(/^[0-9a-f-]{36}$/);
});
