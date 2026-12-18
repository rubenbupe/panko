/**
 * Silent push to closed apps (AR §7.2). Today only APNs (iOS/Mac): no FCM (no Firebase, §1.1 point 2) and no Web
 * Push sender (browsers can't receive silent push; web sync uses SSE).
 *
 * When a space's seq advances, every APNs-registered device of its members (except the one that made the change and
 * any device with an open SSE stream) gets one `content-available` push, coalesced per device: sent
 * `PUSH_DEBOUNCE_SEC` after the first change and at most once every `PUSH_MIN_INTERVAL_SEC`, so a burst of edits is
 * one push. The push carries no recipe data; the app syncs and reloads its widgets.
 */
import type { Database } from "bun:sqlite";
import { createPrivateKey, sign, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import * as http2 from "node:http2";
import type { Config } from "./config";
import type { EventHub } from "./events";
import type { Logger } from "./util";

export interface ApnsRequest {
  /** `api.push.apple.com` or `api.sandbox.push.apple.com`. */
  host: string;
  path: string;
  headers: Record<string, string>;
  body: string;
}
export interface ApnsResponse {
  status: number;
  body: string;
}
/** HTTP/2 transport (injectable: tests use a fake one, no network). */
export interface ApnsTransport {
  send(req: ApnsRequest): Promise<ApnsResponse>;
  close(): void;
}

export const APNS_HOSTS = { production: "api.push.apple.com", sandbox: "api.sandbox.push.apple.com" } as const;

/** One HTTP/2 session per host, reopened when it closes or fails. Bun/Node built-ins only. */
export function http2Transport(timeoutMs = 15_000): ApnsTransport {
  const sessions = new Map<string, http2.ClientHttp2Session>();
  const session = (host: string) => {
    const open = sessions.get(host);
    if (open && !open.closed && !open.destroyed) return open;
    const s = http2.connect(`https://${host}`);
    s.on("error", () => sessions.delete(host));
    s.on("close", () => sessions.delete(host));
    s.on("goaway", () => sessions.delete(host));
    s.unref();
    sessions.set(host, s);
    return s;
  };
  return {
    send(r) {
      return new Promise((resolve, reject) => {
        let req: http2.ClientHttp2Stream;
        try {
          req = session(r.host).request({ ":method": "POST", ":path": r.path, ...r.headers, "content-type": "application/json" });
        } catch (e) {
          sessions.delete(r.host);
          return reject(e);
        }
        let status = 0;
        let body = "";
        req.setEncoding("utf8");
        req.setTimeout(timeoutMs, () => req.close(http2.constants.NGHTTP2_CANCEL));
        req.on("response", (h) => (status = Number(h[":status"] ?? 0)));
        req.on("data", (chunk: string) => (body += chunk));
        req.on("end", () => resolve({ status, body }));
        req.on("close", () => (status ? resolve({ status, body }) : reject(new Error("APNs stream closed"))));
        req.on("error", reject);
        req.end(r.body);
      });
    },
    close() {
      for (const s of sessions.values()) s.close();
      sessions.clear();
    },
  };
}

const b64url = (s: string | Buffer) => Buffer.from(s).toString("base64url");

/** ES256 provider token (`kid` = key ID, `iss` = team ID). Apple accepts it for up to 60 min; renewed every 50. */
export class ApnsTokenSigner {
  private cached: { token: string; at: number } | null = null;
  constructor(
    private readonly key: KeyObject,
    private readonly keyId: string,
    private readonly teamId: string,
    private readonly now: () => number,
  ) {}

  token(): string {
    const t = this.now();
    if (this.cached && t - this.cached.at < 50 * 60_000) return this.cached.token;
    const head = b64url(JSON.stringify({ alg: "ES256", kid: this.keyId }));
    const claims = b64url(JSON.stringify({ iss: this.teamId, iat: Math.floor(t / 1000) }));
    const sig = sign("sha256", Buffer.from(`${head}.${claims}`), { key: this.key, dsaEncoding: "ieee-p1363" });
    this.cached = { token: `${head}.${claims}.${b64url(sig)}`, at: t };
    return this.cached.token;
  }

  invalidate(): void {
    this.cached = null;
  }
}

interface DeviceRow {
  id: string;
  user_id: string;
  push_token: string;
  push_env: string | null;
  push_topic: string | null;
}
interface Pending {
  userId: string;
  /** spaceId → latest seq. */
  spaces: Map<string, number>;
  timer: ReturnType<typeof setTimeout> | null;
}

export class PushService {
  readonly apnsAvailable: boolean;
  private readonly signer: ApnsTokenSigner | null = null;
  private readonly transport: ApnsTransport | null = null;
  private pending = new Map<string, Pending>();
  private lastSent = new Map<string, number>();
  private inFlight = new Set<Promise<void>>();

  constructor(
    private readonly config: Config,
    private readonly db: Database,
    private readonly events: EventHub,
    private readonly log: Logger,
    private readonly now: () => number,
    transport?: ApnsTransport,
  ) {
    const apns = config.apns;
    if (apns) {
      try {
        const key = createPrivateKey(readFileSync(apns.keyFile, "utf8"));
        this.signer = new ApnsTokenSigner(key, apns.keyId, apns.teamId, now);
        this.signer.token(); // fails now, not on the first push, if the key can't sign ES256
        this.transport = transport ?? http2Transport();
      } catch (e) {
        log.error(`APNs disabled: could not load APNS_KEY_FILE (${(e as Error).message})`);
        this.signer = null;
      }
    }
    this.apnsAvailable = !!this.signer && !!this.transport;
  }

  /** A space advanced to `seq` (called after each committed write). */
  spaceChanged(spaceId: string, seq: number, originDeviceId: string | null): void {
    if (!this.apnsAvailable) return;
    const rows = this.db
      .query<{ id: string; user_id: string }, [string]>(
        `SELECT d.id, d.user_id FROM devices d JOIN memberships m ON m.user_id = d.user_id
         WHERE m.space_id = ?1 AND d.revoked_at IS NULL AND d.push_provider = 'apns' AND d.push_token IS NOT NULL`,
      )
      .all(spaceId);
    for (const d of rows) {
      if (d.id === originDeviceId || this.events.hasConnection(d.user_id, d.id)) continue;
      let p = this.pending.get(d.id);
      if (!p) {
        p = { userId: d.user_id, spaces: new Map(), timer: null };
        this.pending.set(d.id, p);
      }
      p.spaces.set(spaceId, Math.max(seq, p.spaces.get(spaceId) ?? 0));
      if (p.timer) continue;
      const t = this.now();
      const due = Math.max(t + this.config.pushDebounceMs, (this.lastSent.get(d.id) ?? -Infinity) + this.config.pushMinIntervalMs);
      p.timer = setTimeout(() => this.track(this.deliver(d.id)), due - t);
      (p.timer as { unref?: () => void }).unref?.();
    }
  }

  /** Sends every pending push now, ignoring the timers (tests, shutdown). */
  async flush(): Promise<void> {
    for (const id of [...this.pending.keys()]) this.track(this.deliver(id));
    while (this.inFlight.size) await Promise.all([...this.inFlight]);
  }

  /** Devices with a pending push (tests). */
  pendingDevices(): string[] {
    return [...this.pending.keys()];
  }

  close(): void {
    for (const p of this.pending.values()) if (p.timer) clearTimeout(p.timer);
    this.pending.clear();
    this.transport?.close();
  }

  private track(p: Promise<void>): void {
    this.inFlight.add(p);
    p.finally(() => this.inFlight.delete(p));
  }

  private async deliver(deviceId: string): Promise<void> {
    const p = this.pending.get(deviceId);
    if (!p) return;
    if (p.timer) clearTimeout(p.timer);
    this.pending.delete(deviceId);
    const d = this.db
      .query<DeviceRow, [string]>(
        "SELECT id, user_id, push_token, push_env, push_topic FROM devices WHERE id = ?1 AND revoked_at IS NULL AND push_provider = 'apns' AND push_token IS NOT NULL",
      )
      .get(deviceId);
    // Unregistered meanwhile, or the app came to the foreground (its SSE stream catches up on its own).
    if (!d || this.events.hasConnection(d.user_id, d.id)) return;
    const topic = d.push_topic ?? this.config.apns?.topic;
    if (!topic) {
      this.log.warn(`APNs: device ${d.id} has no topic and APNS_TOPIC is not set`);
      return;
    }
    this.lastSent.set(deviceId, this.now());
    const only = p.spaces.size === 1 ? [...p.spaces][0]! : null;
    const payload: Record<string, unknown> = { aps: { "content-available": 1 }, t: "sync" };
    if (only) (payload.s = only[0]), (payload.q = only[1]);
    await this.sendApns(d, topic, JSON.stringify(payload), only?.[0] ?? "sync", true);
  }

  private async sendApns(d: DeviceRow, topic: string, body: string, collapseId: string, retry: boolean): Promise<void> {
    const req: ApnsRequest = {
      host: d.push_env === "sandbox" ? APNS_HOSTS.sandbox : APNS_HOSTS.production,
      path: `/3/device/${d.push_token}`,
      headers: {
        authorization: `bearer ${this.signer!.token()}`,
        "apns-push-type": "background",
        "apns-priority": "5",
        "apns-topic": topic,
        "apns-collapse-id": collapseId.slice(0, 64),
        "apns-expiration": String(Math.floor(this.now() / 1000) + 3600),
      },
      body,
    };
    let res: ApnsResponse;
    try {
      res = await this.transport!.send(req);
    } catch (e) {
      this.log.warn(`APNs: send to device ${d.id} failed (${(e as Error).message})`);
      return;
    }
    if (res.status === 200) return;
    let reason = "";
    try {
      reason = String((JSON.parse(res.body) as { reason?: unknown }).reason ?? "");
    } catch {
      /* empty body */
    }
    if (res.status === 410 || (res.status === 400 && (reason === "BadDeviceToken" || reason === "DeviceTokenNotForTopic"))) {
      // The token is dead: forget it (only if the app hasn't registered a new one meanwhile).
      this.db
        .query(
          "UPDATE devices SET push_provider = NULL, push_token = NULL, push_env = NULL, push_topic = NULL, push_subscription = NULL, push_updated_at = NULL WHERE id = ?1 AND push_token = ?2",
        )
        .run(d.id, d.push_token);
      this.log.info(`APNs: removed the push registration of device ${d.id} (${res.status} ${reason})`);
      return;
    }
    if (res.status === 403 && reason === "ExpiredProviderToken" && retry) {
      this.signer!.invalidate();
      return this.sendApns(d, topic, body, collapseId, false);
    }
    this.log.warn(`APNs: device ${d.id} → ${res.status} ${reason}`);
  }
}
