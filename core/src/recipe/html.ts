/**
 * DOM-free HTML utilities (Bun, browser and workers): JSON-LD blocks, simplified tree for microdata, readable text
 * for the AI and metadata (`og:image`, feed links).
 */
import { decodeEntities } from "../domain/text";

export interface HtmlElement {
  tag: string;
  attrs: Record<string, string>;
  children: HtmlNode[];
  parent: HtmlElement | null;
}
export type HtmlNode = HtmlElement | string;

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const RAW = new Set(["script", "style", "noscript", "template", "textarea", "title"]);
const BLOCK = new Set([
  "address", "article", "aside", "blockquote", "br", "dd", "div", "dl", "dt", "fieldset", "figcaption", "figure", "footer", "form",
  "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "li", "main", "nav", "ol", "p", "pre", "section", "table", "tr", "td", "th", "ul",
]);

const ATTR_RE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function parseAttrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(ATTR_RE)) {
    const name = m[1]!.toLowerCase();
    if (!(name in out)) out[name] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return out;
}

/** Tolerant HTML parser: good enough for microdata and text, not for rendering. */
export function parseHtml(html: string): HtmlElement {
  const root: HtmlElement = { tag: "#root", attrs: {}, children: [], parent: null };
  let cur = root;
  let i = 0;
  const n = html.length;
  while (i < n) {
    const lt = html.indexOf("<", i);
    if (lt < 0) {
      cur.children.push(html.slice(i));
      break;
    }
    if (lt > i) cur.children.push(html.slice(i, lt));
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (html[lt + 1] === "!" || html[lt + 1] === "?") {
      const end = html.indexOf(">", lt);
      i = end < 0 ? n : end + 1;
      continue;
    }
    const close = html[lt + 1] === "/";
    const m = /^<\/?([a-zA-Z][a-zA-Z0-9:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/.exec(html.slice(lt, lt + 20000));
    if (!m) {
      cur.children.push("<");
      i = lt + 1;
      continue;
    }
    const tag = m[1]!.toLowerCase();
    i = lt + m[0].length;
    if (close) {
      let el: HtmlElement | null = cur;
      while (el && el.tag !== tag) el = el.parent;
      if (el && el.parent) cur = el.parent;
      continue;
    }
    const el: HtmlElement = { tag, attrs: parseAttrs(m[2] ?? ""), children: [], parent: cur };
    cur.children.push(el);
    if (VOID.has(tag) || /\/\s*$/.test(m[2] ?? "")) continue;
    if (RAW.has(tag)) {
      const endRe = new RegExp(`</${tag}\\s*>`, "i");
      const rest = html.slice(i);
      const em = endRe.exec(rest);
      const body = em ? rest.slice(0, em.index) : rest;
      if (body) el.children.push(body);
      i += em ? em.index + em[0].length : rest.length;
      continue;
    }
    // <p> and <li> are closed implicitly when another of the same kind opens.
    if ((tag === "p" || tag === "li") && cur.tag === tag && cur.parent) {
      cur.children.pop();
      cur = cur.parent;
      el.parent = cur;
      cur.children.push(el);
    }
    cur = el;
  }
  return root;
}

export function* walk(el: HtmlElement): Generator<HtmlElement> {
  for (const c of el.children) {
    if (typeof c === "string") continue;
    yield c;
    yield* walk(c);
  }
}

/** Text of an element; with `blocks` it adds line breaks between block elements. */
export function textOf(el: HtmlNode, blocks = false): string {
  if (typeof el === "string") return el;
  if (el.tag === "script" || el.tag === "style" || el.tag === "template") return "";
  let out = "";
  for (const c of el.children) {
    const isBlock = typeof c !== "string" && BLOCK.has(c.tag);
    if (blocks && isBlock) out += "\n";
    out += textOf(c, blocks);
    if (blocks && isBlock) out += "\n";
  }
  return out;
}

/** Parsed content of the `<script type="application/ld+json">` tags (invalid JSON is ignored). */
export function extractJsonLdBlocks(html: string): unknown[] {
  const out: unknown[] = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  for (const m of html.matchAll(re)) {
    const attrs = parseAttrs(m[1] ?? "");
    if ((attrs.type ?? "").trim().toLowerCase() !== "application/ld+json") continue;
    let body = m[2]!.trim();
    if (body.startsWith("<!--")) body = body.replace(/^<!--/, "").replace(/-->$/, "").trim();
    try {
      out.push(JSON.parse(body));
    } catch {
      try {
        // Some sites leave trailing commas or line breaks inside strings.
        out.push(JSON.parse(body.replace(/,\s*([}\]])/g, "$1").replace(/[\u0000-\u001f]+/g, " ")));
      } catch {
        /* ignored */
      }
    }
  }
  return out;
}

/** Attribute of the `<meta property|name=…>` tags. */
export function metaContent(html: string, names: string[]): string | null {
  const wanted = new Set(names.map((s) => s.toLowerCase()));
  for (const m of html.matchAll(/<meta\b([^>]*)>/gi)) {
    const a = parseAttrs(m[1] ?? "");
    const key = (a.property ?? a.name ?? a.itemprop ?? "").toLowerCase();
    if (wanted.has(key) && a.content) return a.content.trim();
  }
  return null;
}

/** The page's `<title>`. */
export function pageTitle(html: string): string | null {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const t = m ? decodeEntities(m[1]!).replace(/\s+/g, " ").trim() : "";
  return t || null;
}

const NOISE = new Set(["head", "title", "script", "style", "noscript", "template", "nav", "footer", "header", "aside", "form", "iframe", "svg", "button", "select"]);

/**
 * Readable text of a page for the AI (AR §8.1): no scripts, navigation or footer; blocks on lines; collapsed whitespace;
 * trimmed to `maxChars` (30,000 by default). Prefers `<main>`/`<article>` if present and with enough text.
 */
export function readableText(html: string, maxChars = 30000): string {
  const root = parseHtml(html);
  const strip = (el: HtmlElement) => {
    el.children = el.children.filter((c) => typeof c === "string" || !NOISE.has(c.tag));
    for (const c of el.children) if (typeof c !== "string") strip(c);
  };
  strip(root);
  let target: HtmlElement = root;
  for (const el of walk(root)) {
    if (el.tag === "main" || el.tag === "article") {
      if (textOf(el).replace(/\s+/g, "").length > 500) {
        target = el;
        break;
      }
    }
  }
  const text = decodeEntities(textOf(target, true))
    .split("\n")
    .map((l) => l.replace(/[ \t ]+/g, " ").trim())
    .filter((l, idx, arr) => l.length > 0 || (idx > 0 && arr[idx - 1]!.length > 0))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const title = pageTitle(html);
  const full = title && !text.startsWith(title) ? `${title}\n\n${text}` : text;
  return full.length > maxChars ? full.slice(0, maxChars) : full;
}

/** Main image declared by the page (`og:image`, `twitter:image`). */
export function pageImage(html: string): string | null {
  return metaContent(html, ["og:image", "og:image:url", "og:image:secure_url", "twitter:image"]);
}
