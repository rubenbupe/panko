/** Meta (§6.12), SSE (§7.1), app links (`.well-known`, `/i/{token}`). */
import { Hono } from "hono";
import { requestLang, requireAuth, type AppEnv } from "../http";
import { t, type Lang } from "../i18n";
import { HttpError } from "../util";

export const SERVER_VERSION = "1.0.0";

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** Invitation page: opens the app with `panko://` on iOS (no Universal Links), App Links on Android, web fallback. */
export function invitePage(opts: { lang: Lang; token: string; title: string; subtitle: string }): string {
  const token = encodeURIComponent(opts.token);
  const app = `panko://invite/${token}`;
  const web = `/#/invite/${token}`;
  return `<!doctype html>
<html lang="${opts.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(opts.title)} · Panko</title><meta name="robots" content="noindex">
<style>
:root{color-scheme:light dark;--bg:#fffaf3;--fg:#2b2118;--muted:#7a6a5a;--accent:#d98a1c}
@media (prefers-color-scheme:dark){:root{--bg:#1c1611;--fg:#f5ede4;--muted:#b3a393}}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,-apple-system,sans-serif}
main{max-width:420px;padding:32px 16px;text-align:center}h1{font-size:1.5rem;margin:0 0 8px}p{color:var(--muted);margin:0 0 24px}
a.btn{display:block;padding:14px 18px;border-radius:14px;text-decoration:none;font-weight:600;margin:10px 0}
.primary{background:var(--accent);color:#fff}.secondary{border:1px solid var(--muted);color:var(--fg)}
</style></head><body><main>
<h1>${esc(opts.title)}</h1><p>${esc(opts.subtitle)}</p>
<a class="btn primary" id="open" href="${app}">${esc(t(opts.lang, "invite_open_app"))}</a>
<a class="btn secondary" href="${web}">${esc(t(opts.lang, "invite_open_web"))}</a>
</main><script>
(function(){var ua=navigator.userAgent||"";var ios=/iPhone|iPad|iPod/.test(ua)||(/Macintosh/.test(ua)&&"ontouchend" in document);
if(ios){setTimeout(function(){location.href=${JSON.stringify(app)}},50);}
else if(!/Android/.test(ua)){location.replace(${JSON.stringify(web)});}})();
</script></body></html>`;
}

export function metaRoutes() {
  const r = new Hono<AppEnv>();

  r.get("/v1/health", (c) => c.json({ ok: true }));

  r.get("/v1/meta", (c) => {
    const services = c.get("services");
    const s = services.config;
    return c.json({
      apiVersion: 1,
      schemaVersion: 1,
      serverVersion: SERVER_VERSION,
      // an empty server always accepts the first account (it becomes the admin), so clients don't ask for an invite
      openSignup: s.openSignup || services.accounts.userCount() === 0,
      emailVerification: !s.smtp ? "off" : s.requireEmailVerification ? "required" : "optional",
      minClientVersion: { ios: null, android: null, web: null },
    });
  });

  r.get("/v1/events", requireAuth, (c) => {
    const s = c.get("services");
    const a = c.get("auth");
    const spaces = s.accounts.spacesOf(a.user.id).map((sp) => ({ spaceId: sp.id, seq: sp.seq, epoch: sp.epoch }));
    return s.events.open(a.user.id, a.device?.id ?? null, { userId: a.user.id, deviceId: a.device?.id ?? null, serverTime: Date.now(), spaces });
  });

  r.get("/.well-known/apple-app-site-association", (c) => {
    const s = c.get("services").config;
    c.header("Cache-Control", "public, max-age=3600");
    const apps = s.appleAppId ? [s.appleAppId] : [];
    return c.json({
      applinks: { details: apps.length ? [{ appIDs: apps, components: [{ "/": "/i/*", comment: "Invitations" }, { "/": "/r/*", comment: "Recipes" }] }] : [] },
      webcredentials: { apps },
    });
  });

  r.get("/.well-known/assetlinks.json", (c) => {
    const s = c.get("services").config;
    c.header("Cache-Control", "public, max-age=3600");
    return c.json(
      s.androidCertSha256.length
        ? [{ relation: ["delegate_permission/common.handle_all_urls"], target: { namespace: "android_app", package_name: s.androidPackage, sha256_cert_fingerprints: s.androidCertSha256 } }]
        : [],
    );
  });

  r.get("/i/:token", (c) => {
    const s = c.get("services");
    const token = c.req.param("token");
    if (!/^pk_i_[A-Za-z0-9_-]{20,80}$/.test(token)) throw new HttpError(404, "invite_not_found");
    const inv = s.accounts.inviteByToken(token);
    const lang = requestLang(c);
    let title = t(lang, "invite_title");
    let subtitle = t(lang, "invite_subtitle");
    if (inv) {
      const space = s.accounts.space(inv.space_id);
      const by = s.accounts.userById(inv.created_by)?.name;
      title = space ? t(lang, "invite_title_space", { space: space.name }) : title;
      subtitle = by ? t(lang, "invite_subtitle_by", { name: by }) : subtitle;
    }
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    c.header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'");
    c.header("Content-Language", lang);
    c.header("Vary", "Accept-Language");
    return c.html(invitePage({ lang, token, title, subtitle }));
  });

  return r;
}
