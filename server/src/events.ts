/** Per-user SSE event stream (AR §7.1). */

interface Conn {
  userId: string;
  deviceId: string | null;
  controller: ReadableStreamDefaultController<Uint8Array>;
  openedAt: number;
  closed: boolean;
  timers: ReturnType<typeof setTimeout>[];
}

const enc = new TextEncoder();

export class EventHub {
  private conns = new Map<string, Set<Conn>>();
  /** `space` coalescing: (user, space) → pending event. */
  private pendingSpace = new Map<string, { data: unknown; timer: ReturnType<typeof setTimeout> | null; last: number }>();

  constructor(
    private readonly opts: { maxPerUser: number; pingMs?: number; maxAgeMs?: number; coalesceMs?: number } = { maxPerUser: 10 },
  ) {}

  /** Opens a stream. `hello` is the first event. */
  open(userId: string, deviceId: string | null, hello: unknown): Response {
    let conn: Conn;
    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        conn = { userId, deviceId, controller, openedAt: Date.now(), closed: false, timers: [] };
        const set = this.conns.get(userId) ?? new Set();
        this.conns.set(userId, set);
        set.add(conn);
        while (set.size > this.opts.maxPerUser) {
          const oldest = [...set].sort((a, b) => a.openedAt - b.openedAt)[0]!;
          this.close(oldest);
        }
        this.write(conn, `event: hello\ndata: ${JSON.stringify(hello)}\n\n`);
        const ping = setInterval(() => this.write(conn, ": ping\n\n"), this.opts.pingMs ?? 25_000);
        const maxAge = setTimeout(() => this.close(conn), this.opts.maxAgeMs ?? 3_600_000);
        conn.timers.push(ping as unknown as ReturnType<typeof setTimeout>, maxAge);
      },
      cancel: () => this.close(conn),
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Accel-Buffering": "no",
        Connection: "keep-alive",
      },
    });
  }

  private write(c: Conn, s: string): void {
    if (c.closed) return;
    try {
      c.controller.enqueue(enc.encode(s));
    } catch {
      this.close(c);
    }
  }

  private close(c: Conn): void {
    if (c.closed) return;
    c.closed = true;
    for (const t of c.timers) clearTimeout(t), clearInterval(t as unknown as ReturnType<typeof setInterval>);
    try {
      c.controller.close();
    } catch {
      /* already closed */
    }
    this.conns.get(c.userId)?.delete(c);
  }

  send(userId: string, event: string, data: unknown, opts: { onlyDevice?: string; closeAfter?: boolean } = {}): void {
    for (const c of [...(this.conns.get(userId) ?? [])]) {
      if (opts.onlyDevice && c.deviceId !== opts.onlyDevice) continue;
      this.write(c, `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      if (opts.closeAfter) this.close(c);
    }
  }

  /** Coalesced `space` event: at most 1 per (user, space) every 500 ms; always with the latest state. */
  sendSpace(userId: string, data: { spaceId: string; seq: number; epoch: string }): void {
    const key = `${userId}\u0000${data.spaceId}`;
    const coalesce = this.opts.coalesceMs ?? 500;
    const p = this.pendingSpace.get(key);
    const t = Date.now();
    if (!p || (p.timer === null && t - p.last >= coalesce)) {
      this.send(userId, "space", data);
      this.pendingSpace.set(key, { data, timer: null, last: t });
      return;
    }
    p.data = data;
    if (p.timer) return;
    p.timer = setTimeout(() => {
      p.timer = null;
      p.last = Date.now();
      this.send(userId, "space", p.data);
    }, Math.max(0, coalesce - (t - p.last)));
  }

  hasConnection(userId: string, deviceId?: string): boolean {
    const set = this.conns.get(userId);
    if (!set) return false;
    return deviceId ? [...set].some((c) => c.deviceId === deviceId) : set.size > 0;
  }

  closeDevice(userId: string, deviceId: string): void {
    for (const c of [...(this.conns.get(userId) ?? [])]) if (c.deviceId === deviceId) this.close(c);
  }

  closeAll(): void {
    for (const set of this.conns.values()) for (const c of [...set]) this.close(c);
    for (const p of this.pendingSpace.values()) if (p.timer) clearTimeout(p.timer);
    this.pendingSpace.clear();
  }
}
