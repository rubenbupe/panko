/** Language of error messages and emails (docs/I18N.md §3). */
import { afterEach, describe, expect, test } from "bun:test";
import { UI_LANGUAGES } from "@panko/core/domain";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { acceptLanguageTag, jobErrorMessage, LANGS, parseAcceptLanguage, resolveLang } from "../src/i18n";
import { memoryMailer } from "../src/mail";
import { HttpError } from "../src/util";
import { makeServer, PASSWORD, type TestServer } from "./helpers";

let srv: TestServer | null = null;
afterEach(() => {
  srv?.close();
  srv = null;
});

const LOCALES = join(import.meta.dir, "../src/locales");
type Catalog = Record<string, Record<string, string>>;
const readCatalog = (lang: string): Catalog => JSON.parse(readFileSync(join(LOCALES, `${lang}.json`), "utf8"));
const placeholders = (s: string) => [...new Set([...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort().join();

/** every gap of a language against the source (es): missing/extra keys, empty texts, different {placeholders} */
function catalogIssues(lang: string, src: Catalog, cat: Catalog): string[] {
  const out: string[] = [];
  for (const section of new Set([...Object.keys(src), ...Object.keys(cat)])) {
    const a = src[section] ?? {};
    const b = cat[section];
    if (!b) {
      out.push(`${lang}: missing section ${section}`);
      continue;
    }
    for (const k of Object.keys(a)) if (!(k in b)) out.push(`${lang}: missing ${section}.${k}`);
    for (const k of Object.keys(b)) if (!(k in a)) out.push(`${lang}: extra ${section}.${k}`);
    for (const [k, v] of Object.entries(b)) {
      if (typeof v !== "string" || !v.trim()) out.push(`${lang}: empty ${section}.${k}`);
      else if (k in a && placeholders(v) !== placeholders(a[k]!)) out.push(`${lang}: ${section}.${k}: {${placeholders(v)}} ≠ source {${placeholders(a[k]!)}}`);
    }
  }
  return out;
}

describe("catalogs (src/locales)", () => {
  test("one file per UI language, no others", () => {
    expect(readdirSync(LOCALES).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort()).toEqual([...LANGS].sort());
  });
  for (const lang of LANGS)
    test(`${lang}: same sections, keys and placeholders as es`, () => {
      expect(catalogIssues(lang, readCatalog("es"), readCatalog(lang))).toEqual([]);
    });
  test("the check catches gaps", () => {
    const src = readCatalog("es");
    const broken = structuredClone(readCatalog("en"));
    delete broken.codes!.not_found;
    broken.texts!.stale = "x";
    broken.texts!.password_length = "Between {max} and 256.";
    broken.mail!.resetSubject = " ";
    expect(catalogIssues("en", src, broken)).toEqual([
      "en: missing codes.not_found",
      "en: extra texts.stale",
      "en: texts.password_length: {max} ≠ source {min}",
      "en: empty mail.resetSubject",
    ]);
  });
});

describe("language selection", () => {
  test("every UI language of shared/data/languages.json has server texts", () => {
    expect([...LANGS] as string[]).toEqual([...UI_LANGUAGES]);
  });
  test("Accept-Language: the first supported language by q order", () => {
    expect(parseAcceptLanguage("en-GB,en;q=0.9,es;q=0.8")).toBe("en");
    expect(parseAcceptLanguage("ja-JP, es;q=0.5, en;q=0.4")).toBe("es");
    expect(parseAcceptLanguage("fr-FR, es;q=0.5")).toBe("fr");
    expect(parseAcceptLanguage("pt-BR,pt;q=0.9")).toBe("pt-BR");
    expect(parseAcceptLanguage("pt-AO")).toBe("pt-PT");
    expect(parseAcceptLanguage("eu-ES,es;q=0.8")).toBe("eu");
    expect(parseAcceptLanguage("en;q=0.2, es-MX")).toBe("es");
    expect(parseAcceptLanguage("es;q=0, en")).toBe("en");
    expect(parseAcceptLanguage("ja-JP,ru")).toBeNull();
    expect(parseAcceptLanguage("")).toBeNull();
    expect(parseAcceptLanguage(null)).toBeNull();
  });
  test("without a header, the profile; otherwise Spanish", () => {
    expect(resolveLang(null, "en-US")).toBe("en");
    expect(resolveLang("ja", "en-US")).toBe("en");
    expect(resolveLang(null, "de-AT")).toBe("de");
    expect(resolveLang(null, "ja-JP")).toBe("en");
    expect(resolveLang(null, "es-MX")).toBe("es");
    expect(resolveLang(null, null)).toBe("es");
    expect(resolveLang("en", "es-ES")).toBe("en");
  });
  test("profile tag on sign-up", () => {
    expect(acceptLanguageTag("en-GB,en;q=0.9")).toBe("en-GB");
    expect(acceptLanguageTag("ja-JP,es-MX;q=0.8")).toBe("es-MX");
    expect(acceptLanguageTag("fr-CA,es-MX;q=0.8")).toBe("fr-CA");
    expect(acceptLanguageTag("ja-JP")).toBeNull();
  });
  test("HttpError: same code, text in each language", () => {
    const e = new HttpError(409, "space_limit", { key: "space_limit", params: { max: 5 } });
    expect(e.message).toContain("5 espacios");
    expect(e.localized("en")).toBe("You can have up to 5 shared spaces. Delete or leave one to create another.");
    expect(new HttpError(401, "invalid_credentials").localized("en")).toBe("Wrong email or password.");
    expect(new HttpError(400, "invalid_request", "/x must be string").localized("en")).toBe("/x must be string");
    expect(jobErrorMessage("en", "extraction_failed", "a; b")).toBe("Couldn't extract the recipe. (a; b)");
  });
});

describe("API responses", () => {
  test("message per Accept-Language; without a header, the profile language; codes do not change", async () => {
    srv = makeServer({ PANKO_OPEN_SIGNUP: "true" });
    await srv.register("ana@panko.test");
    const es = await srv.req("POST", "/v1/auth/login", { body: { email: "ana@panko.test", password: "mal", device: { name: "T", platform: "web" } } });
    expect(es.body.error).toEqual({ code: "invalid_credentials", message: "Correo o contraseña incorrectos." });
    const en = await srv.req("POST", "/v1/auth/login", { headers: { "Accept-Language": "en-US,en;q=0.9" }, body: { email: "ana@panko.test", password: "mal", device: { name: "T", platform: "web" } } });
    expect(en.body.error).toEqual({ code: "invalid_credentials", message: "Wrong email or password." });

    // English profile: without Accept-Language, errors for its requests come out in English
    const luis = await srv.register("luis@panko.test", { locale: "en-GB" });
    expect(luis.user.locale).toBe("en-GB");
    const personal = luis.user.personalSpaceId;
    const del = await srv.req("DELETE", `/v1/spaces/${personal}`, { token: luis.token });
    expect([del.status, del.body.error.code, del.body.error.message]).toEqual([403, "forbidden", "The personal space can't be deleted."]);
    const delEs = await srv.req("DELETE", `/v1/spaces/${personal}`, { token: luis.token, headers: { "Accept-Language": "es-ES" } });
    expect(delEs.body.error.message).toBe("El espacio personal no se puede borrar.");
  });

  test("shared space quota (space_limit) in both languages", async () => {
    srv = makeServer({ SPACES_MAX_PER_USER: "1" });
    const a = await srv.register("ana@panko.test");
    expect((await srv.req("POST", "/v1/spaces", { token: a.token, body: { name: "Casa" } })).status).toBe(201);
    const es = await srv.req("POST", "/v1/spaces", { token: a.token, body: { name: "Otra" } });
    expect([es.status, es.body.error.code, es.body.error.message]).toEqual([409, "space_limit", "Puedes tener hasta 1 espacios compartidos. Borra o deja uno para crear otro."]);
    const en = await srv.req("POST", "/v1/spaces", { token: a.token, body: { name: "Otra" }, headers: { "Accept-Language": "en" } });
    expect([en.body.error.code, en.body.error.message]).toEqual(["space_limit", "You can have up to 1 shared spaces. Delete or leave one to create another."]);
  });

  test("PATCH /v1/me changes locale and with it the default language", async () => {
    srv = makeServer();
    const a = await srv.register("ana@panko.test");
    expect(a.user.locale).toBe("es-ES");
    const p = await srv.req("PATCH", "/v1/me", { token: a.token, body: { locale: "en-US" } });
    expect(p.body.locale ?? p.body.user?.locale).toBe("en-US");
    const r = await srv.req("DELETE", `/v1/spaces/${a.user.personalSpaceId}`, { token: a.token });
    expect(r.body.error.message).toBe("The personal space can't be deleted.");
  });

  test("sign-up without locale: the Accept-Language one", async () => {
    srv = makeServer();
    const r = await srv.req("POST", "/v1/auth/register", {
      headers: { "Accept-Language": "en-GB,en;q=0.9" },
      body: { email: "eve@panko.test", password: PASSWORD, name: "Eve", device: { name: "T", platform: "web" } },
    });
    expect(r.status).toBe(201);
    expect(r.body.user.locale).toBe("en-GB");
  });
});

describe("emails", () => {
  test("verification and password recovery in the request or profile language", async () => {
    const mailer = memoryMailer();
    srv = makeServer({ SMTP_HOST: "smtp.invalid", PANKO_OPEN_SIGNUP: "true" }, { mailer });
    await srv.req("POST", "/v1/auth/register", {
      headers: { "Accept-Language": "en-US" },
      body: { email: "eve@panko.test", password: PASSWORD, name: "Eve", device: { name: "T", platform: "web" } },
    });
    expect(mailer.sent!.at(-1)!.subject).toBe("Confirm your email for Panko");
    expect(mailer.sent!.at(-1)!.text).toStartWith("Hi Eve,");

    await srv.register("ana@panko.test");
    expect(mailer.sent!.at(-1)!.subject).toBe("Confirma tu correo en Panko");

    // forgot password without Accept-Language: the account profile language (eve → en-US)
    await srv.req("POST", "/v1/auth/password/forgot", { body: { email: "eve@panko.test" } });
    expect(mailer.sent!.at(-1)!.subject).toBe("Reset your Panko password");
    // with Accept-Language the request wins
    await srv.req("POST", "/v1/auth/password/forgot", { headers: { "Accept-Language": "es" }, body: { email: "eve@panko.test" } });
    expect(mailer.sent!.at(-1)!.subject).toBe("Restablece tu contraseña de Panko");
    await srv.req("POST", "/v1/auth/password/forgot", { body: { email: "ana@panko.test" } });
    expect(mailer.sent!.at(-1)!.subject).toBe("Restablece tu contraseña de Panko");
  });
});
