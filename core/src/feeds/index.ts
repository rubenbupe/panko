/** @panko/core/feeds — `parseFeed` (RSS 2.0 / Atom / RDF, no DOM) and `discoverFeedLinks` (AR §10; fixtures feeds.expected.json). */
import { cleanHtml, decodeEntities } from "../domain/text";

export interface FeedItem {
  id: string;
  title: string;
  link: string | null;
  imageUrl: string | null;
  publishedAt: number | null;
  summary: string;
}

export interface ParsedFeed {
  title: string;
  siteUrl: string | null;
  iconUrl: string | null;
  items: FeedItem[];
}

interface XmlEl {
  name: string;
  attrs: Record<string, string>;
  children: XmlEl[];
  text: string;
}

/** Minimal, tolerant XML parser (CDATA, entities, comments). */
function parseXml(xml: string): XmlEl {
  const root: XmlEl = { name: "#root", attrs: {}, children: [], text: "" };
  const stack: XmlEl[] = [root];
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<(\/?)([A-Za-z_][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g;
  for (const m of xml.matchAll(re)) {
    const top = stack[stack.length - 1]!;
    if (m[1] !== undefined) {
      top.text += m[1];
      continue;
    }
    if (m[6] !== undefined) {
      top.text += decodeEntities(m[6]);
      continue;
    }
    if (!m[3]) continue;
    const name = m[3].toLowerCase();
    if (m[2] === "/") {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i]!.name === name) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const a of (m[4] ?? "").matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]!.toLowerCase()] = decodeEntities(a[2] ?? a[3] ?? "");
    const el: XmlEl = { name, attrs, children: [], text: "" };
    top.children.push(el);
    if (m[5] !== "/") stack.push(el);
  }
  return root;
}

const local = (n: string) => n.slice(n.indexOf(":") + 1);
const child = (el: XmlEl, ...names: string[]) => el.children.find((c) => names.includes(c.name));
const children = (el: XmlEl, ...names: string[]) => el.children.filter((c) => names.includes(c.name));
const txt = (el: XmlEl | undefined) => (el ? el.text.trim() : "");
const plain = (s: string) => cleanHtml(s);

function findFirst(el: XmlEl, pred: (e: XmlEl) => boolean): XmlEl | undefined {
  for (const c of el.children) {
    if (pred(c)) return c;
    const r = findFirst(c, pred);
    if (r) return r;
  }
  return undefined;
}

function imgInHtml(html: string): string | null {
  const m = /<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/i.exec(html);
  return m ? decodeEntities(m[1]!) : null;
}

function parseDate(s: string): number | null {
  if (!s.trim()) return null;
  const t = Date.parse(s.trim());
  return Number.isFinite(t) ? t : null;
}

function itemImage(item: XmlEl, htmlFields: string[]): string | null {
  for (const c of item.children) {
    if ((c.name === "media:content" || c.name === "media:thumbnail") && c.attrs.url) {
      if (c.name === "media:thumbnail" || !c.attrs.medium || c.attrs.medium === "image" || (c.attrs.type ?? "").startsWith("image/")) return c.attrs.url;
    }
    if (c.name === "media:group") {
      const inner = c.children.find((g) => (g.name === "media:content" || g.name === "media:thumbnail") && g.attrs.url);
      if (inner) return inner.attrs.url!;
    }
    if (c.name === "enclosure" && c.attrs.url && (c.attrs.type ?? "").startsWith("image/")) return c.attrs.url;
    if (c.name === "itunes:image" && c.attrs.href) return c.attrs.href;
  }
  for (const h of htmlFields) {
    const img = imgInHtml(h);
    if (img) return img;
  }
  return null;
}

/** Parses an RSS/Atom/RDF feed. Returns null if it is not one. */
export function parseFeed(xml: string): ParsedFeed | null {
  const root = parseXml(xml);
  const top = root.children.find((c) => ["rss", "feed", "rdf:rdf"].includes(c.name)) ?? root.children.find((c) => local(c.name) === "rdf");
  if (!top) return null;
  if (top.name === "feed") {
    const linkEl = children(top, "link").find((l) => !l.attrs.rel || l.attrs.rel === "alternate");
    const items: FeedItem[] = children(top, "entry").map((e) => {
      const link = (children(e, "link").find((l) => !l.attrs.rel || l.attrs.rel === "alternate") ?? child(e, "link"))?.attrs.href ?? null;
      const content = txt(child(e, "content"));
      const summary = txt(child(e, "summary"));
      return {
        id: txt(child(e, "id")) || link || txt(child(e, "title")),
        title: plain(txt(child(e, "title"))),
        link,
        imageUrl: itemImage(e, [content, summary]),
        publishedAt: parseDate(txt(child(e, "published"))) ?? parseDate(txt(child(e, "updated"))),
        summary: plain(summary || content).slice(0, 500),
      };
    });
    return {
      title: plain(txt(child(top, "title"))),
      siteUrl: linkEl?.attrs.href ?? null,
      iconUrl: txt(child(top, "icon")) || txt(child(top, "logo")) || null,
      items,
    };
  }
  const channel = child(top, "channel") ?? top;
  const itemEls = children(channel, "item").length ? children(channel, "item") : children(top, "item");
  const items: FeedItem[] = itemEls.map((it) => {
    const link = txt(child(it, "link")) || null;
    const guid = txt(child(it, "guid"));
    const description = txt(child(it, "description"));
    const content = txt(child(it, "content:encoded"));
    return {
      id: guid || link || txt(child(it, "title")),
      title: plain(txt(child(it, "title"))),
      link,
      imageUrl: itemImage(it, [description, content]),
      publishedAt: parseDate(txt(child(it, "pubdate"))) ?? parseDate(txt(child(it, "dc:date"))),
      summary: plain(description || content).slice(0, 500),
    };
  });
  const image = child(channel, "image");
  return {
    title: plain(txt(child(channel, "title"))),
    siteUrl: txt(child(channel, "link")) || null,
    iconUrl: (image && txt(child(image, "url"))) || findFirst(channel, (e) => e.name === "itunes:image")?.attrs.href || null,
    items,
  };
}

/** `<link rel="alternate" type="application/(rss|atom)+xml" href>` of an HTML page, resolved against `baseUrl`. */
export function discoverFeedLinks(html: string, baseUrl: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<link\b([^>]*)>/gi)) {
    const attrs: Record<string, string> = {};
    for (const a of m[1]!.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) attrs[a[1]!.toLowerCase()] = decodeEntities(a[2] ?? a[3] ?? a[4] ?? "");
    const rel = (attrs.rel ?? "").toLowerCase().split(/\s+/);
    const type = (attrs.type ?? "").toLowerCase();
    if (!rel.includes("alternate") || !/^application\/(rss|atom|rdf)\+xml$|^application\/feed\+json$/.test(type) || !attrs.href) continue;
    try {
      const u = new URL(attrs.href, baseUrl).href;
      if (!out.includes(u)) out.push(u);
    } catch {
      /* ignored */
    }
  }
  return out;
}

/** Does it look like a feed (to decide whether a URL is a feed or a website)? */
export function looksLikeFeed(body: string): boolean {
  const head = body.slice(0, 2000).toLowerCase();
  return /<rss\b|<feed\b|<rdf:rdf\b/.test(head);
}
