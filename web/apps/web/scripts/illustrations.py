"""Line-art dish illustrations for the prototype (no sample photos in the repo).

Drawn in the design system's doodle manner: one ink outline, flat warm fills,
slightly wobbly shapes. Writes ../public/img/*.svg. Run: python3 apps/web/scripts/illustrations.py
"""
import math, random, pathlib

OUT = pathlib.Path(__file__).resolve().parent.parent / "public" / "img"
INK = "#3a2614"
W, H = 480, 360


def smooth(points):
    """closed Catmull-Rom spline through points -> SVG path"""
    n = len(points)
    d = f"M{points[0][0]:.1f} {points[0][1]:.1f}"
    for i in range(n):
        p0, p1, p2, p3 = points[i - 1], points[i], points[(i + 1) % n], points[(i + 2) % n]
        c1 = (p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6)
        c2 = (p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6)
        d += f"C{c1[0]:.1f} {c1[1]:.1f} {c2[0]:.1f} {c2[1]:.1f} {p2[0]:.1f} {p2[1]:.1f}"
    return d + "Z"


def blob(cx, cy, rx, ry=None, rnd=None, wob=0.035, n=12, rot=0):
    ry = ry or rx
    rnd = rnd or random
    pts = []
    for i in range(n):
        a = 2 * math.pi * i / n
        k = 1 + rnd.uniform(-wob, wob)
        x, y = rx * k * math.cos(a), ry * k * math.sin(a)
        r = math.radians(rot)
        pts.append((cx + x * math.cos(r) - y * math.sin(r), cy + x * math.sin(r) + y * math.cos(r)))
    return smooth(pts)


def shape(d, fill, sw=3, stroke=INK, extra=""):
    s = f' stroke="{stroke}" stroke-width="{sw}"' if stroke else ' stroke="none"'
    return f'<path d="{d}" fill="{fill}"{s}{extra}/>'


def shadow(cx, cy, rx, ry=None, dy=10, a=0.13):
    return f'<ellipse cx="{cx+4}" cy="{cy+dy}" rx="{rx}" ry="{ry or rx}" fill="{INK}" opacity="{a}"/>'


def line(d, sw=3, stroke=INK, extra=""):
    return f'<path d="{d}" fill="none" stroke="{stroke}" stroke-width="{sw}"{extra}/>'


def svg(name, bg, body):
    s = (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" '
        f'stroke-linecap="round" stroke-linejoin="round">'
        f'<rect width="{W}" height="{H}" fill="{bg}"/>{body}</svg>'
    )
    (OUT / f"{name}.svg").write_text(s)


def crumbs(rnd, n, box, colors, r=(1.5, 3.5)):
    x0, y0, x1, y1 = box
    out = []
    for _ in range(n):
        out.append(f'<circle cx="{rnd.uniform(x0,x1):.1f}" cy="{rnd.uniform(y0,y1):.1f}" r="{rnd.uniform(*r):.1f}" fill="{rnd.choice(colors)}"/>')
    return "".join(out)


def leaf(x, y, size, angle, fill="#6f9a4a"):
    d = f"M0 0C{size*0.3} {-size*0.35} {size*0.75} {-size*0.3} {size} 0C{size*0.75} {size*0.3} {size*0.3} {size*0.35} 0 0Z"
    return f'<g transform="translate({x} {y}) rotate({angle})"><path d="{d}" fill="{fill}" stroke="{INK}" stroke-width="2.5"/><path d="M2 0H{size*0.8:.0f}" stroke="{INK}" stroke-width="1.6" fill="none"/></g>'


def parsley(x, y, s=1, rot=0):
    parts = [line(f"M0 0C{-4*s} {-14*s} {-2*s} {-26*s} {4*s} {-36*s}", 2.4)]
    for i, (dx, dy, a) in enumerate([(-6, -30, -40), (8, -24, 20), (-8, -16, -60), (6, -12, 40), (3, -38, -5)]):
        parts.append(f'<g transform="translate({dx*s} {dy*s}) rotate({a})"><path d="{blob(0,0,7*s,5*s,random.Random(i),0.12,8)}" fill="#7aa54f" stroke="{INK}" stroke-width="2.2"/></g>')
    return f'<g transform="translate({x} {y}) rotate({rot})">{"".join(parts)}</g>'


def gingham(x, y, w, h, rot, color="#c4462c"):
    stripes = "".join(f'<rect x="{i}" y="0" width="14" height="{h}" fill="{color}" opacity="0.22"/>' for i in range(0, int(w), 28))
    stripes += "".join(f'<rect x="0" y="{i}" width="{w}" height="14" fill="{color}" opacity="0.22"/>' for i in range(0, int(h), 28))
    return (f'<g transform="translate({x} {y}) rotate({rot})"><rect width="{w}" height="{h}" fill="#fbf3e6"/>{stripes}'
            f'<rect width="{w}" height="{h}" fill="none" stroke="{INK}" stroke-width="3" opacity="0.0"/></g>')


def fork(x, y, rot, s=1.0):
    d = (f"M0 0 L0 {-70*s} M-9 {-110*s} L-9 {-82*s} C-9 {-72*s} 9 {-72*s} 9 {-82*s} L9 {-110*s} M0 {-110*s} L0 {-84*s}")
    return f'<g transform="translate({x} {y}) rotate({rot})"><path d="M-4 0 L-4 {-70*s} L4 {-70*s} L4 0 Q0 8 -4 0Z" fill="#e9e1d4" stroke="{INK}" stroke-width="2.6"/>{line(d, 2.6)}</g>'


def spoon(x, y, rot, fill="#d7a066"):
    return (f'<g transform="translate({x} {y}) rotate({rot})"><path d="{blob(0,-30,16,24,random.Random(7),0.03)}" fill="{fill}" stroke="{INK}" stroke-width="3"/>'
            f'<path d="M-5 -6 L-6 110 Q0 118 6 110 L5 -6Z" fill="{fill}" stroke="{INK}" stroke-width="3"/></g>')


# ---------------------------------------------------------------- dishes
def tortilla():
    r = random.Random(1)
    b = gingham(-60, 210, 330, 240, -14)
    b += shadow(250, 182, 138)
    b += shape(blob(250, 180, 138, rnd=r, wob=0.01, n=16), "#fffaf1")
    b += f'<circle cx="250" cy="180" r="112" fill="none" stroke="#efe2cd" stroke-width="3"/>'
    b += shape(blob(250, 180, 100, rnd=r, wob=0.03, n=14), "#eab54a")
    for i in range(16):
        b += f'<ellipse cx="{r.uniform(175,325):.0f}" cy="{r.uniform(110,250):.0f}" rx="{r.uniform(6,14):.0f}" ry="{r.uniform(4,8):.0f}" fill="#c9842a" opacity="0.55" transform="rotate({r.uniform(0,180):.0f} 250 180)"/>'
    # the cut wedge, showing the plate
    b += f'<path d="M250 180 L350 160 A100 100 0 0 1 336 232 Z" fill="#fffaf1" stroke="{INK}" stroke-width="3"/>'
    b += f'<path d="M253 184 L338 229" stroke="#f6dc94" stroke-width="7" fill="none"/>'
    b += f'<path d="M253 178 L347 160" stroke="#f6dc94" stroke-width="7" fill="none"/>'
    # the slice, set aside on a small plate
    b += shadow(400, 70, 58)
    b += shape(blob(400, 68, 58, rnd=r, wob=0.01), "#fffaf1")
    b += f'<g transform="translate(372 50) rotate(18)"><path d="M0 0 L92 -18 A94 94 0 0 1 80 46 Z" fill="#eab54a" stroke="{INK}" stroke-width="3"/>'
    b += f'<path d="M6 4 L80 42" stroke="#f6dc94" stroke-width="8"/><path d="M8 7 L76 41" stroke="#e8c26a" stroke-width="2" stroke-dasharray="6 7"/></g>'
    b += fork(98, 330, -24)
    b += parsley(120, 120, 1.1, -20)
    b += crumbs(r, 10, (60, 40, 440, 330), ["#c9842a", "#7aa54f"], (1.5, 2.6))
    svg("omelette", "#f3e6d0", b)


def lentejas():
    r = random.Random(2)
    b = f'<rect x="0" y="250" width="{W}" height="110" fill="#e3d3b8"/>' + "".join(
        line(f"M0 {y} H{W}", 2, "#cdb99a") for y in (270, 300, 330))
    b += shadow(225, 175, 150, 142)
    b += shape(blob(225, 172, 150, 142, r, 0.01, 18), "#c4683a")
    b += shape(blob(225, 172, 124, 116, r, 0.02, 16), "#7c4524")
    for _ in range(170):
        x, y = r.uniform(110, 340), r.uniform(65, 280)
        if (x - 225) ** 2 / 118 ** 2 + (y - 172) ** 2 / 110 ** 2 < 1:
            b += f'<ellipse cx="{x:.1f}" cy="{y:.1f}" rx="4.2" ry="3" fill="{r.choice(["#a5683d","#8f5530","#b47a4a"])}" transform="rotate({r.uniform(0,180):.0f} {x:.1f} {y:.1f})"/>'
    for cx, cy in [(180, 130), (262, 210), (210, 236), (290, 120), (160, 200)]:
        b += f'<circle cx="{cx}" cy="{cy}" r="13" fill="#ec8a3c" stroke="{INK}" stroke-width="2.6"/><circle cx="{cx}" cy="{cy}" r="5.5" fill="none" stroke="#f6b26b" stroke-width="2"/>'
    for cx, cy in [(240, 150), (300, 175), (195, 175), (250, 255)]:
        b += f'<circle cx="{cx}" cy="{cy}" r="15" fill="#b8402a" stroke="{INK}" stroke-width="2.6"/>' + crumbs(r, 4, (cx - 8, cy - 8, cx + 8, cy + 8), ["#f2c9a8"], (1.5, 2.4))
    b += leaf(150, 90, 46, 30, "#7b9a4c")
    b += spoon(380, 80, 38)
    b += crumbs(r, 14, (370, 200, 470, 350), ["#a5683d"], (2, 3))
    svg("lentils", "#efe3cd", b)


def curry():
    r = random.Random(3)
    b = "".join(f'<rect x="{x}" y="{y}" width="58" height="58" fill="#d5e0e4" stroke="#c3d1d6" stroke-width="2"/>' for x in range(0, W, 60) for y in range(0, H, 60))
    b += shadow(215, 185, 140)
    b += shape(blob(215, 182, 140, rnd=r, wob=0.008, n=18), "#fbf7ef")
    b += shape(blob(215, 182, 112, rnd=r, wob=0.03), "#e3922c")
    b += line("M175 160 C190 140 235 140 245 165 C255 190 225 210 205 200 C190 192 195 172 212 172 C225 172 228 186 218 190", 5, "#fff3dc")
    for _ in range(22):
        x, y = r.uniform(125, 305), r.uniform(95, 270)
        if (x - 215) ** 2 + (y - 182) ** 2 < 100 ** 2:
            b += f'<circle cx="{x:.0f}" cy="{y:.0f}" r="9" fill="#efd39b" stroke="{INK}" stroke-width="2.2"/><path d="M{x-3:.0f} {y-4:.0f} q3 3 0 7" fill="none" stroke="{INK}" stroke-width="1.6"/>'
    for i, (x, y, a) in enumerate([(150, 150, -30), (260, 230, 20), (280, 130, 160), (170, 240, -120)]):
        b += leaf(x, y, 34, a, "#5f8f3c")
    b += shadow(400, 290, 62)
    b += shape(blob(400, 288, 62, rnd=r, wob=0.01), "#fbf7ef")
    b += shape(blob(400, 288, 46, rnd=r, wob=0.05), "#fffdf6")
    b += crumbs(r, 40, (365, 255, 435, 320), ["#efe6cf"], (2, 3))
    b += f'<g transform="translate(400 70) rotate(-20)"><path d="M-36 0 A36 36 0 0 1 36 0 Z" fill="#a7c75a" stroke="{INK}" stroke-width="3"/><path d="M-28 -2 A28 28 0 0 1 28 -2Z" fill="#d6e89a"/>' + "".join(line(f"M0 -2 L{28*math.cos(math.radians(a)):.0f} {-28*math.sin(math.radians(a)):.0f}", 1.6) for a in (30, 60, 90, 120, 150)) + "</g>"
    b += parsley(70, 300, 1.0, 10)
    svg("curry", "#dce6e9", b)


def bizcocho():
    r = random.Random(4)
    b = "".join(line(f"M{x} 0 V{H}", 3, "#b9a589") for x in range(20, W, 40)) + "".join(line(f"M0 {y} H{W}", 3, "#b9a589") for y in range(20, H, 40))
    b = f'<g opacity="0.55">{b}</g>'
    b += shadow(215, 180, 135)
    b += shape(blob(215, 178, 135, rnd=r, wob=0.015, n=16), "#c98a3c")
    b += shape(blob(215, 178, 112, rnd=r, wob=0.025, n=16), "#e6b263")
    b += line("M140 150 C170 172 200 150 230 176 C255 196 270 176 292 196", 3)
    b += line("M150 152 C172 168 198 156 228 182", 2, "#c98a3c")
    b += crumbs(r, 70, (110, 70, 320, 290), ["#fffaf0", "#fff6e6"], (1.2, 2.6))
    b += f'<path d="M215 178 L350 178 A135 135 0 0 1 330 248 Z" fill="#f3ead8" stroke="{INK}" stroke-width="3"/>'
    b += f'<g transform="translate(392 230) rotate(10)"><path d="M0 0 L120 0 A122 122 0 0 1 104 62 Z" transform="translate(-60 -24)" fill="#f7d98b" stroke="{INK}" stroke-width="3"/>' + crumbs(r, 14, (-50, -20, 40, 30), ["#e9c06a"], (1.4, 2.2)) + "</g>"
    b += shadow(395, 80, 44)
    b += shape(blob(395, 78, 44, rnd=r, wob=0.01), "#fdfcf8")
    b += shape(blob(395, 78, 34, rnd=r, wob=0.03), "#f6f2ea")
    b += f'<path d="M372 76 q22 -10 44 0" fill="none" stroke="#e5dccd" stroke-width="3"/>'
    b += f'<g transform="translate(80 300)"><circle r="34" fill="#f6d44c" stroke="{INK}" stroke-width="3"/><circle r="26" fill="#fbe98c"/>' + "".join(line(f"M0 0 L{24*math.cos(a):.0f} {24*math.sin(a):.0f}", 1.6, "#e7c43a") for a in [i * math.pi / 4 for i in range(8)]) + "</g>"
    svg("sponge-cake", "#ead9bf", b)


def gazpacho():
    r = random.Random(5)
    b = gingham(250, -40, 280, 200, 12, "#5e8f3c")
    for cx, cy, rr in [(150, 190, 92), (330, 230, 74)]:
        b += shadow(cx, cy, rr)
        b += shape(blob(cx, cy, rr, rnd=r, wob=0.008), "#fffaf1")
        b += shape(blob(cx, cy, rr - 18, rnd=r, wob=0.03), "#de5a3c")
        b += crumbs(r, 8, (cx - 30, cy - 30, cx + 30, cy + 30), ["#8fb36a"], (3.5, 5))
        b += crumbs(r, 5, (cx - 35, cy - 35, cx + 35, cy + 35), ["#e9c27c"], (4, 6))
        b += f'<circle cx="{cx+10}" cy="{cy-12}" r="7" fill="#e5d45a" opacity="0.85"/><circle cx="{cx-14}" cy="{cy+8}" r="4" fill="#e5d45a" opacity="0.85"/>'
    b += f'<g transform="translate(90 70)"><path d="{blob(0,0,44,40,r,0.05)}" fill="#e0483a" stroke="{INK}" stroke-width="3"/><path d="M-8 -36 l8 6 l9 -8 l-2 10 l10 4 l-12 2 l-4 10 l-4 -10 l-12 0 l9 -6z" fill="#6f9a4a" stroke="{INK}" stroke-width="2.2"/></g>'
    b += f'<g transform="translate(400 90) rotate(25)"><rect x="-52" y="-14" width="104" height="28" rx="14" fill="#7ea65a" stroke="{INK}" stroke-width="3"/><ellipse cx="52" cy="0" rx="6" ry="14" fill="#c9dfa2" stroke="{INK}" stroke-width="2.4"/></g>'
    b += f'<g transform="translate(70 300) rotate(-10)"><path d="M0 0 C10 -30 60 -30 70 0 C60 20 10 20 0 0Z" fill="#e7c07c" stroke="{INK}" stroke-width="3"/>' + crumbs(r, 6, (14, -8, 56, 6), ["#c99a52"], (1.5, 2.2)) + "</g>"
    svg("gazpacho-soup", "#f2e1cf", b)


def croquetas():
    r = random.Random(6)
    b = shadow(230, 185, 150, 120)
    b += shape(blob(230, 182, 150, 120, r, 0.01, 18), "#3f5560")
    b += shape(blob(230, 182, 132, 103, r, 0.01, 18), "#4b6470", stroke=None)
    for (x, y, a) in [(170, 140, -20), (235, 125, 10), (300, 150, 30), (165, 215, 15), (232, 225, -10), (295, 220, 25)]:
        b += f'<g transform="translate({x} {y}) rotate({a})"><rect x="-34" y="-17" width="68" height="34" rx="17" fill="#d99a4c" stroke="{INK}" stroke-width="3"/>' + crumbs(r, 12, (-28, -12, 28, 12), ["#b97a32", "#efc27e"], (1.2, 2.2)) + "</g>"
    b += f'<g transform="translate(395 260)"><path d="M-30 0 A30 30 0 0 1 30 0Z" fill="#f4d84c" stroke="{INK}" stroke-width="3" transform="rotate(-30)"/></g>'
    b += shadow(400, 80, 42)
    b += shape(blob(400, 78, 42, rnd=r, wob=0.01), "#fbf5e8")
    b += shape(blob(400, 78, 30, rnd=r, wob=0.05), "#f8efc9", stroke=None)
    b += parsley(70, 320, 1.0, 20)
    svg("croquettes", "#efe0c4", b)


def arroz():
    r = random.Random(7)
    b = shadow(235, 180, 160)
    b += shape(blob(235, 178, 160, rnd=r, wob=0.006, n=20), "#b85d30")
    b += shape(blob(235, 178, 138, rnd=r, wob=0.015, n=18), "#e7b647")
    for _ in range(260):
        x, y = r.uniform(100, 370), r.uniform(45, 315)
        if (x - 235) ** 2 + (y - 178) ** 2 < 130 ** 2:
            b += f'<ellipse cx="{x:.0f}" cy="{y:.0f}" rx="3.4" ry="1.6" fill="#f6dd8e" transform="rotate({r.uniform(0,180):.0f} {x:.0f} {y:.0f})"/>'
    b += f'<g transform="translate(235 178)"><path d="{blob(0,0,30,28,r,0.06)}" fill="#f3eee2" stroke="{INK}" stroke-width="3"/>' + line("M-12 -22 C-16 -6 -14 10 -8 24 M10 -24 C16 -8 14 10 8 24 M0 -28 V26", 2) + "</g>"
    for a in range(0, 360, 45):
        x, y = 235 + 82 * math.cos(math.radians(a)), 178 + 82 * math.sin(math.radians(a))
        if a % 90 == 0:
            b += f'<circle cx="{x:.0f}" cy="{y:.0f}" r="19" fill="#d9503c" stroke="{INK}" stroke-width="2.6"/><circle cx="{x:.0f}" cy="{y:.0f}" r="8" fill="#f08a6e"/>'
        else:
            b += f'<ellipse cx="{x:.0f}" cy="{y:.0f}" rx="20" ry="15" fill="#f1d796" stroke="{INK}" stroke-width="2.6"/>'
    for a in range(20, 360, 60):
        x, y = 235 + 115 * math.cos(math.radians(a)), 178 + 115 * math.sin(math.radians(a))
        b += f'<circle cx="{x:.0f}" cy="{y:.0f}" r="12" fill="#3b2a2a" stroke="{INK}" stroke-width="2.4"/>' + crumbs(r, 3, (x - 6, y - 6, x + 6, y + 6), ["#f3eee2"], (1.2, 1.8))
    b += crumbs(r, 14, (110, 60, 360, 300), ["#ead09a"], (4, 5.5))
    svg("rice", "#ecdcc2", b)


def pan():
    r = random.Random(8)
    b = f'<g transform="rotate(-8 240 180)"><rect x="40" y="40" width="400" height="290" rx="8" fill="#f6efe2"/>' + "".join(line(f"M40 {y} H440", 2, "#e2d3bd") for y in range(52, 330, 10)) + "</g>"
    b += shadow(240, 185, 170, 108)
    b += shape(blob(240, 180, 170, 108, r, 0.02, 16, -6), "#b8732f")
    b += shape(blob(240, 180, 146, 86, r, 0.03, 14, -6), "#d1914a", stroke=None)
    b += f'<path d="M110 196 C170 150 290 140 372 160" fill="none" stroke="#f3e2c0" stroke-width="16"/>'
    b += line("M110 196 C170 150 290 140 372 160", 3)
    b += crumbs(r, 90, (100, 100, 380, 260), ["#fbf3e3", "#f1e2c5"], (1, 2.4))
    b += f'<g transform="translate(400 300) rotate(-35)">' + line("M0 0 L0 -110", 3) + "".join(
        f'<path d="{blob(s*9, -40 - i*16, 8, 13, r, 0.04, 8)}" fill="#e6c071" stroke="{INK}" stroke-width="2.4"/>' for i in range(4) for s in (-1, 1)) + "</g>"
    svg("bread", "#e9dcc6", b)


def calabaza():
    r = random.Random(9)
    b = f'<rect width="{W}" height="{H}" fill="#3f3a35"/>' + "".join(line(f"M0 {y} C160 {y+8} 320 {y-8} {W} {y}", 2, "#4a443e") for y in range(10, H, 24))
    b += shadow(215, 185, 138, a=0.3)
    b += shape(blob(215, 182, 138, rnd=r, wob=0.008, n=18), "#ede6d8")
    b += shape(blob(215, 182, 108, rnd=r, wob=0.025), "#f0943a")
    b += line("M160 170 C185 150 235 150 250 175 C262 196 230 214 208 204 C192 196 200 178 214 180", 4.5, "#fff2df")
    b += crumbs(r, 10, (150, 120, 280, 250), ["#2e2a26"], (1.2, 2))
    for (x, y, a) in [(250, 140, 30), (180, 220, -20), (270, 215, 70), (175, 145, 110), (225, 240, 10)]:
        b += f'<ellipse cx="{x}" cy="{y}" rx="9" ry="5" fill="#9cba5c" stroke="{INK}" stroke-width="2" transform="rotate({a} {x} {y})"/>'
    b += f'<g transform="translate(395 90)"><path d="{blob(0,0,52,44,r,0.03)}" fill="#e98a2c" stroke="{INK}" stroke-width="3"/>' + line("M-24 -38 C-34 -10 -34 14 -22 40 M0 -44 V44 M24 -38 C34 -10 34 14 22 40", 2.4) + f'<path d="M-4 -44 C-6 -58 6 -62 10 -56" fill="none" stroke="#6b5a2c" stroke-width="7"/></g>'
    b += crumbs(r, 9, (340, 220, 460, 340), ["#e7dcc2"], (3.5, 5))
    svg("pumpkin", "#3f3a35", b)


for f in (tortilla, lentejas, curry, bizcocho, gazpacho, croquetas, arroz, pan, calabaza):
    f()
print("ok", sorted(p.name for p in OUT.glob("*.svg")))
