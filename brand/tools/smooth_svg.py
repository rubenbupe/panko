#!/usr/bin/env python3
"""Cleans up auto-traced SVG artwork: pixel staircases, spikes, notches and floating specks.

Each <path> is redrawn from its shape, not from its points:
  1. rasterised (even-odd) at SCALE pixels per path unit;
  2. a morphological opening then closing with a disc of RADIUS units removes protrusions (spikes, specks) and
     indentations (notches) narrower than about 2 x RADIUS;
  3. the outlines are traced again (marching squares), lightly smoothed, and fitted with cubic Béziers
     (Schneider's algorithm) within TOLERANCE units;
  4. outlines enclosing less than MIN_AREA square units are dropped.
Paths are layers painted in order: before the closing, each one is joined with the (opened) paths painted over it,
so a notch where two layers meet on the silhouette is filled by the lower one (the extra area stays hidden under
the upper layers).

Usage: smooth_svg.py [--radius R] [--tolerance T] [--min-area A] file.svg [...]   (rewrites the files in place)
Needs Python 3 with numpy and Pillow.
"""
import argparse
import math
import re
import sys

import numpy as np
from PIL import Image, ImageDraw

SCALE = 2.0

# ---------------------------------------------------------------- path parsing


def tokens(d):
    for m in re.finditer(r"[MmCcSsLlHhVvZzQqTt]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?", d):
        yield m.group(0)


def parse(d):
    """Subpaths of a path's d (M, L, H, V, C, S, Q, T, Z), flattened to point lists."""
    toks = list(tokens(d))
    i, cmd = 0, None
    x = y = sx = sy = 0.0
    last_ctrl = None
    subs, cur = [], []

    def num():
        nonlocal i
        v = float(toks[i])
        i += 1
        return v

    def cubic(p0, p1, p2, p3):
        n = max(4, int(math.dist(p0, p1) + math.dist(p1, p2) + math.dist(p2, p3)) // 2)
        for k in range(1, n + 1):
            t = k / n
            a = (1 - t) ** 3
            b = 3 * (1 - t) ** 2 * t
            c = 3 * (1 - t) * t * t
            e = t ** 3
            cur.append((a * p0[0] + b * p1[0] + c * p2[0] + e * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + e * p3[1]))

    while i < len(toks):
        t = toks[i]
        if re.fullmatch(r"[A-Za-z]", t):
            cmd = t
            i += 1
            if cmd in "Zz":
                if cur:
                    subs.append(cur)
                cur = []
                x, y = sx, sy
                last_ctrl = None
                continue
        rel = cmd.islower()
        C = cmd.upper()
        ox, oy = (x, y) if rel else (0.0, 0.0)
        if C == "M":
            if cur:
                subs.append(cur)
            x, y = num() + ox, num() + oy
            sx, sy = x, y
            cur = [(x, y)]
            cmd = "l" if rel else "L"
            last_ctrl = None
        elif C == "L":
            x, y = num() + ox, num() + oy
            cur.append((x, y))
            last_ctrl = None
        elif C == "H":
            x = num() + ox
            cur.append((x, y))
            last_ctrl = None
        elif C == "V":
            y = num() + oy
            cur.append((x, y))
            last_ctrl = None
        elif C == "C":
            p1 = (num() + ox, num() + oy)
            p2 = (num() + ox, num() + oy)
            p3 = (num() + ox, num() + oy)
            cubic((x, y), p1, p2, p3)
            last_ctrl = p2
            x, y = p3
        elif C == "S":
            p1 = (2 * x - last_ctrl[0], 2 * y - last_ctrl[1]) if last_ctrl else (x, y)
            p2 = (num() + ox, num() + oy)
            p3 = (num() + ox, num() + oy)
            cubic((x, y), p1, p2, p3)
            last_ctrl = p2
            x, y = p3
        elif C == "Q":
            q = (num() + ox, num() + oy)
            p3 = (num() + ox, num() + oy)
            cubic((x, y), (x + 2 / 3 * (q[0] - x), y + 2 / 3 * (q[1] - y)), (p3[0] + 2 / 3 * (q[0] - p3[0]), p3[1] + 2 / 3 * (q[1] - p3[1])), p3)
            last_ctrl = None
            x, y = p3
        else:
            raise ValueError(f"unsupported path command {cmd}")
    if cur:
        subs.append(cur)
    return subs


# ---------------------------------------------------------------- raster + morphology


def rasterise(subs, frame):
    x0, y0, w, h = frame
    mask = np.zeros((h, w), dtype=bool)
    for sp in subs:
        if len(sp) < 3:
            continue
        img = Image.new("1", (w, h), 0)
        ImageDraw.Draw(img).polygon([((px - x0) * SCALE, (py - y0) * SCALE) for px, py in sp], fill=1)
        mask ^= np.array(img, dtype=bool)  # even-odd
    return mask


def frame_of(all_subs, pad=40):
    xs = [p[0] for subs in all_subs for s in subs for p in s]
    ys = [p[1] for subs in all_subs for s in subs for p in s]
    x0, y0 = min(xs) - pad, min(ys) - pad
    return x0, y0, int((max(xs) - x0 + pad) * SCALE) + 1, int((max(ys) - y0 + pad) * SCALE) + 1


def disc_conv(mask, r):
    """How many pixels of a disc of radius r around each pixel are set (FFT convolution)."""
    k = int(math.ceil(r))
    yy, xx = np.mgrid[-k : k + 1, -k : k + 1]
    disc = (xx * xx + yy * yy <= r * r).astype(np.float64)
    h, w = mask.shape
    H, W = h + 2 * k + 1, w + 2 * k + 1
    f = np.fft.rfft2(mask.astype(np.float64), s=(H, W)) * np.fft.rfft2(disc, s=(H, W))
    out = np.fft.irfft2(f, s=(H, W))[k : k + h, k : k + w]
    return out, disc.sum()


def dilate(mask, r):
    c, _ = disc_conv(mask, r)
    return c > 0.5


def erode(mask, r):
    c, n = disc_conv(mask, r)
    return c > n - 0.5


# ---------------------------------------------------------------- contours (marching squares on the pixel grid)


def contours(mask):
    """Closed outlines of the set pixels, in pixel-centre coordinates, with the shape on their left."""
    m = np.pad(mask, 1).astype(np.uint8)
    tl, tr, br, bl = m[:-1, :-1], m[:-1, 1:], m[1:, 1:], m[1:, :-1]
    code = tl * 8 + tr * 4 + br * 2 + bl
    # edge midpoints of cell (r, c): top, right, bottom, left; coordinates in the padded pixel grid
    segs = {
        1: [("L", "B")], 2: [("B", "R")], 3: [("L", "R")], 4: [("R", "T")], 5: [("L", "T"), ("R", "B")], 6: [("B", "T")],
        7: [("L", "T")], 8: [("T", "L")], 9: [("T", "B")], 10: [("T", "R"), ("B", "L")], 11: [("T", "R")],
        12: [("R", "L")], 13: [("R", "B")], 14: [("B", "L")],
    }

    def pt(r, c, e):
        return {"T": (c + 0.5, r), "R": (c + 1, r + 0.5), "B": (c + 0.5, r + 1), "L": (c, r + 0.5)}[e]

    nxt = {}
    rs, cs = np.nonzero((code > 0) & (code < 15))
    for r, c in zip(rs.tolist(), cs.tolist()):
        for a, b in segs[int(code[r, c])]:
            nxt[pt(r, c, a)] = pt(r, c, b)
    loops = []
    while nxt:
        start, cur = next(iter(nxt.items()))
        del nxt[start]
        loop = [start]
        while cur != start and cur in nxt:
            loop.append(cur)
            cur = nxt.pop(cur)
        if len(loop) > 8:
            loops.append(np.array(loop, dtype=np.float64) - 1.0)  # undo the padding
    return loops


def area(p):
    x, y = p[:, 0], p[:, 1]
    return 0.5 * (np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1)))


def resample(p, step):
    q = np.vstack([p, p[:1]])
    seg = np.hypot(*np.diff(q, axis=0).T)
    s = np.concatenate([[0], np.cumsum(seg)])
    n = max(8, int(s[-1] / step))
    t = np.linspace(0, s[-1], n, endpoint=False)
    return np.column_stack([np.interp(t, s, q[:, 0]), np.interp(t, s, q[:, 1])])


def gauss(p, sigma):
    if sigma <= 0:
        return p
    k = int(3 * sigma)
    w = np.exp(-0.5 * (np.arange(-k, k + 1) / sigma) ** 2)
    w /= w.sum()
    out = np.zeros_like(p)
    for i, wi in zip(range(-k, k + 1), w):
        out += wi * np.roll(p, -i, axis=0)
    return out


# ---------------------------------------------------------------- Bézier fitting (Schneider, Graphics Gems)


def bez(ctrl, t):
    t = t[:, None]
    return (1 - t) ** 3 * ctrl[0] + 3 * (1 - t) ** 2 * t * ctrl[1] + 3 * (1 - t) * t * t * ctrl[2] + t ** 3 * ctrl[3]


def bez_d(ctrl, t):
    t = t[:, None]
    return 3 * (1 - t) ** 2 * (ctrl[1] - ctrl[0]) + 6 * (1 - t) * t * (ctrl[2] - ctrl[1]) + 3 * t * t * (ctrl[3] - ctrl[2])


def bez_dd(ctrl, t):
    t = t[:, None]
    return 6 * (1 - t) * (ctrl[2] - 2 * ctrl[1] + ctrl[0]) + 6 * t * (ctrl[3] - 2 * ctrl[2] + ctrl[1])


def unit(v):
    n = np.linalg.norm(v)
    return v / n if n > 1e-12 else v


def chord_params(pts):
    d = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(pts, axis=0).T))])
    return d / d[-1] if d[-1] > 0 else d


def generate(pts, u, t1, t2):
    a1 = t1[None, :] * (3 * (1 - u) ** 2 * u)[:, None]
    a2 = t2[None, :] * (3 * (1 - u) * u * u)[:, None]
    c00, c01, c11 = (a1 * a1).sum(), (a1 * a2).sum(), (a2 * a2).sum()
    first, last = pts[0], pts[-1]
    base = (1 - u) ** 3 + 3 * (1 - u) ** 2 * u
    tmp = pts - (first[None, :] * base[:, None] + last[None, :] * (3 * (1 - u) * u * u + u ** 3)[:, None])
    x0, x1 = (a1 * tmp).sum(), (a2 * tmp).sum()
    det = c00 * c11 - c01 * c01
    seg = np.linalg.norm(last - first)
    if abs(det) > 1e-12:
        al, ar = (x0 * c11 - x1 * c01) / det, (c00 * x1 - c01 * x0) / det
    else:
        al = ar = seg / 3
    if al < 1e-6 * seg or ar < 1e-6 * seg:
        al = ar = seg / 3
    return np.array([first, first + t1 * al, last + t2 * ar, last])


def reparam(ctrl, pts, u):
    d = bez(ctrl, u) - pts
    d1, d2 = bez_d(ctrl, u), bez_dd(ctrl, u)
    num = (d * d1).sum(1)
    den = (d1 * d1).sum(1) + (d * d2).sum(1)
    ok = np.abs(den) > 1e-12
    out = u.copy()
    out[ok] = u[ok] - num[ok] / den[ok]
    return np.clip(out, 0, 1)


def fit(pts, t1, t2, tol, out):
    if len(pts) == 2:
        dist = np.linalg.norm(pts[1] - pts[0]) / 3
        out.append(np.array([pts[0], pts[0] + t1 * dist, pts[1] + t2 * dist, pts[1]]))
        return
    u = chord_params(pts)
    ctrl = generate(pts, u, t1, t2)
    err = np.hypot(*(bez(ctrl, u) - pts).T)
    split = int(np.argmax(err))
    if err[split] < tol:
        out.append(ctrl)
        return
    if err[split] < tol * 4:
        for _ in range(6):
            u = reparam(ctrl, pts, u)
            ctrl = generate(pts, u, t1, t2)
            err = np.hypot(*(bez(ctrl, u) - pts).T)
            split = int(np.argmax(err))
            if err[split] < tol:
                out.append(ctrl)
                return
    split = min(max(split, 1), len(pts) - 2)
    tc = unit(pts[split - 1] - pts[split + 1])
    fit(pts[: split + 1], t1, tc, tol, out)
    fit(pts[split:], -tc, t2, tol, out)


def fit_closed(p, tol):
    # start at the sharpest turn so a corner, if any, sits on the seam
    prev, nextp = np.roll(p, 1, axis=0), np.roll(p, -1, axis=0)
    a = np.arctan2(*(p - prev).T[::-1]) - np.arctan2(*(nextp - p).T[::-1])
    a = np.abs((a + np.pi) % (2 * np.pi) - np.pi)
    s = int(np.argmax(a))
    p = np.roll(p, -s, axis=0)
    pts = np.vstack([p, p[:1]])
    t = unit(pts[1] - pts[-2])
    out = []
    fit(pts, t, -t, tol, out)
    return out


# ---------------------------------------------------------------- one path


def fmt(v):
    s = f"{v:.1f}"
    return "0" if s in ("0.0", "-0.0") else s.rstrip("0").rstrip(".")


def outline(mask, frame, tol, min_area):
    x0, y0 = frame[0], frame[1]
    parts = []
    for loop in contours(mask):
        if abs(area(loop)) / SCALE ** 2 < min_area:
            continue
        p = gauss(resample(loop, 1.0), 1.6)
        p = p / SCALE + np.array([x0, y0])
        curves = fit_closed(p, tol)
        s = f"M{fmt(curves[0][0][0])} {fmt(curves[0][0][1])}"
        for c in curves:
            s += "C" + " ".join(f"{fmt(c[k][0])} {fmt(c[k][1])}" for k in (1, 2, 3))
        parts.append(s + "Z")
    return "".join(parts)


def bbox(mask, margin):
    rows, cols = np.any(mask, 1), np.any(mask, 0)
    if not rows.any():
        return None
    r0, r1 = np.nonzero(rows)[0][[0, -1]]
    c0, c1 = np.nonzero(cols)[0][[0, -1]]
    h, w = mask.shape
    return slice(max(0, r0 - margin), min(h, r1 + margin + 1)), slice(max(0, c0 - margin), min(w, c1 + margin + 1))


def smooth_paths(ds, radius, tol, min_area):
    """New d for each path of one drawing (in paint order)."""
    all_subs = [parse(d) for d in ds]
    if not any(all_subs):
        return ds
    frame = frame_of([s for s in all_subs if s])
    r = radius * SCALE
    margin = int(4 * r) + 4
    opened = []
    for subs in all_subs:
        m = rasterise(subs, frame) if subs else np.zeros((frame[3], frame[2]), bool)
        box = bbox(m, margin)
        if box is not None and r > 0:
            m[box] = dilate(erode(m[box], r), r)  # opening: spikes and specks go
        opened.append(m)
    above = np.zeros((frame[3], frame[2]), bool)
    results = [None] * len(ds)
    for i in range(len(ds) - 1, -1, -1):
        m = opened[i]
        box = bbox(m, margin)
        if box is None:
            results[i] = ds[i] if not all_subs[i] else ""
        else:
            joined = m[box] | above[box]
            if r > 0:
                joined = erode(dilate(joined, r), r)  # closing: notches fill
            full = np.zeros_like(m)
            full[box] = joined
            results[i] = outline(full, frame, tol, min_area)
        above |= m
    return results


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--radius", type=float, default=9.0, help="features narrower than ~2x this (path units) go")
    ap.add_argument("--tolerance", type=float, default=0.6, help="max Bézier fit error (path units)")
    ap.add_argument("--min-area", type=float, default=400.0, help="outlines smaller than this (square path units) go")
    ap.add_argument("files", nargs="+")
    a = ap.parse_args()
    for f in a.files:
        svg = open(f).read()
        pat = re.compile(r'(<path\b[^>]*?\bd=")([^"]*)(")')
        new_ds = iter(smooth_paths([m.group(2) for m in pat.finditer(svg)], a.radius, a.tolerance, a.min_area))
        new = pat.sub(lambda m: m.group(1) + next(new_ds) + m.group(3), svg)
        open(f, "w").write(new)
        print(f"{f}: {len(svg)} -> {len(new)} bytes", file=sys.stderr)


if __name__ == "__main__":
    main()
