/** URL normalization (AR §8.3; vectors url-normalize.json). */

export type VideoPlatform = "youtube" | "tiktok" | "instagram";

export interface NormalizedUrl {
  url: string;
  platform: VideoPlatform | null;
  videoId: string | null;
  shortLink: boolean;
}

const TRACKING = new Set([
  "fbclid", "gclid", "dclid", "msclkid", "yclid", "mc_cid", "mc_eid", "igsh", "igshid", "si", "feature", "ref", "ref_src", "_ga", "_gl",
]);

const YT_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtube-nocookie.com", "www.youtube-nocookie.com", "youtu.be"]);

function videoUrl(u: URL): NormalizedUrl | null {
  const host = u.hostname;
  if (YT_HOSTS.has(host)) {
    let id: string | null = null;
    if (host === "youtu.be") id = u.pathname.split("/")[1] || null;
    else if (u.pathname === "/watch") id = u.searchParams.get("v");
    else {
      const m = /^\/(shorts|embed|live)\/([^/?#]+)/.exec(u.pathname);
      if (m) id = m[2]!;
    }
    if (id && /^[A-Za-z0-9_-]{6,20}$/.test(id)) {
      return { url: `https://www.youtube.com/watch?v=${id}`, platform: "youtube", videoId: id, shortLink: false };
    }
    return null;
  }
  if (host === "tiktok.com" || host.endsWith(".tiktok.com")) {
    if (host === "vm.tiktok.com" || host === "vt.tiktok.com") {
      const path = u.pathname.replace(/\/+$/, "");
      return { url: `https://${host}${path}`, platform: "tiktok", videoId: null, shortLink: true };
    }
    const m = /^\/(@[^/]+)\/video\/(\d+)/.exec(u.pathname);
    if (m) return { url: `https://www.tiktok.com/${m[1]}/video/${m[2]}`, platform: "tiktok", videoId: m[2]!, shortLink: false };
    return null;
  }
  if (host === "instagram.com" || host === "www.instagram.com" || host === "m.instagram.com") {
    let m = /^\/(?:reel|reels|tv)\/([^/?#]+)/.exec(u.pathname);
    if (m) return { url: `https://www.instagram.com/reel/${m[1]}/`, platform: "instagram", videoId: m[1]!, shortLink: false };
    m = /^\/p\/([^/?#]+)/.exec(u.pathname);
    if (m) return { url: `https://www.instagram.com/p/${m[1]}/`, platform: "instagram", videoId: m[1]!, shortLink: false };
    return null;
  }
  return null;
}

/** `normalizeUrl(input)` → `{url, platform, videoId, shortLink}` or null if not http(s). */
export function normalizeUrl(input: string): NormalizedUrl | null {
  let s = input.trim();
  if (!s || /\s/.test(s)) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = "https://" + s;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (!u.hostname || !u.hostname.includes(".") && u.hostname !== "localhost") return null;
  u.hash = "";
  const video = videoUrl(u);
  if (video) return video;
  const params = [...u.searchParams.entries()].filter(([k]) => !k.toLowerCase().startsWith("utm_") && !TRACKING.has(k.toLowerCase()));
  params.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  let path = u.pathname;
  if (path.length > 1 && path.endsWith("/")) path = path.replace(/\/+$/, "") || "/";
  const query = params.length ? "?" + new URLSearchParams(params).toString() : "";
  const port = u.port ? `:${u.port}` : "";
  return { url: `${u.protocol}//${u.hostname}${port}${path}${query}`, platform: null, videoId: null, shortLink: false };
}

/** Video platform of a URL (or null). */
export function videoPlatform(url: string | null | undefined): VideoPlatform | null {
  if (!url) return null;
  return normalizeUrl(url)?.platform ?? null;
}

/** Host without `www.`. */
export function hostWithoutWww(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const h = new URL(url).hostname;
    if (!h) return null;
    return h.startsWith("www.") ? h.slice(4) : h;
  } catch {
    return null;
  }
}
