/** Hybrid Logical Clock (AR §5.2; vectors hlc.json). */

export const HLC_RE = /^[0-9]{13}-[0-9a-f]{4}-[0-9a-f]{16}$/;
export const HLC_ZERO = "0000000000000-0000-0000000000000000";
const MAX_COUNTER = 0xffff;

export interface HlcParts {
  wall: number;
  counter: number;
  node: string;
}

export function isHlc(s: unknown): s is string {
  return typeof s === "string" && HLC_RE.test(s);
}

export function parseHlc(s: string): HlcParts {
  if (!HLC_RE.test(s)) throw new Error(`invalid HLC: ${s}`);
  return { wall: Number(s.slice(0, 13)), counter: parseInt(s.slice(14, 18), 16), node: s.slice(19) };
}

export function formatHlc(wall: number, counter: number, node: string): string {
  return `${String(Math.floor(wall)).padStart(13, "0")}-${counter.toString(16).padStart(4, "0")}-${node}`;
}

/** Total order = lexicographic order of the string. */
export function compareHlc(a: string, b: string): -1 | 0 | 1 {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function hlcFromMs(ms: number, node: string): string {
  return formatHlc(ms, 0, node);
}

export function randomNodeId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface HlcState {
  node: string;
  wall: number;
  counter: number;
  /** Highest remote HLC observed (to reset after clock_skew). */
  maxRemote: string;
}

/** HLC clock with serializable state (`state`). */
export class Hlc {
  node: string;
  wall: number;
  counter: number;
  maxRemote: string;

  constructor(node: string, initial?: string | null, maxRemote: string = HLC_ZERO) {
    if (!/^[0-9a-f]{16}$/.test(node)) throw new Error(`invalid HLC node: ${node}`);
    this.node = node;
    if (initial) {
      const p = parseHlc(initial);
      this.wall = p.wall;
      this.counter = p.counter;
    } else {
      this.wall = 0;
      this.counter = 0;
    }
    this.maxRemote = maxRemote;
  }

  static fromState(s: HlcState): Hlc {
    const c = new Hlc(s.node, null, s.maxRemote);
    c.wall = s.wall;
    c.counter = s.counter;
    return c;
  }

  get state(): HlcState {
    return { node: this.node, wall: this.wall, counter: this.counter, maxRemote: this.maxRemote };
  }

  /** Current state formatted with the local node. */
  current(): string {
    return formatHlc(this.wall, this.counter, this.node);
  }

  /** New HLC for a local write at physical time `pt` (ms). */
  now(pt: number): string {
    let w = Math.max(this.wall, Math.floor(pt));
    let c: number;
    if (w === this.wall) {
      c = this.counter + 1;
      if (c > MAX_COUNTER) {
        w += 1;
        c = 0;
      }
    } else c = 0;
    this.wall = w;
    this.counter = c;
    return formatHlc(w, c, this.node);
  }

  /** Observes a remote HLC (does not increment). */
  observe(remote: string): void {
    const r = parseHlc(remote);
    if (r.wall > this.wall || (r.wall === this.wall && r.counter > this.counter)) {
      this.wall = r.wall;
      this.counter = r.counter;
    }
    if (remote > this.maxRemote) this.maxRemote = remote;
  }

  /** After `clock_skew`: state = max((pt, 0), maxRemote) (AR §5.8). */
  reset(pt: number): void {
    const mr = parseHlc(this.maxRemote);
    if (Math.floor(pt) > mr.wall || (Math.floor(pt) === mr.wall && 0 >= mr.counter)) {
      this.wall = Math.floor(pt);
      this.counter = 0;
    } else {
      this.wall = mr.wall;
      this.counter = mr.counter;
    }
  }
}
