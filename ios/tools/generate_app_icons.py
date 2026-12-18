#!/usr/bin/env python3
"""Generates the iOS app icons (one per accent color) from `brand/`.

Output (in ios/Panko/):
  - Assets.xcassets/AppIcon.appiconset            apricot (primary icon): light, dark and tinted
  - Assets.xcassets/AppIcon-<accent>.appiconset   the other 8 accents (alternate icons)

With `--prune`, icon sets, thumbnails and Icon Composer documents of accents no longer listed are removed.
  - Assets.xcassets/AppIconPreview-<accent>.imageset   thumbnails (light/dark) for Settings
  - AppIcon.icon / AppIcon-<accent>.icon           Icon Composer documents (Liquid Glass, iOS 26+)

Usage: python3 -I ios/tools/generate_app_icons.py [--prune]   (requires Pillow; installs nothing)
"""
from __future__ import annotations

import json
import re
import shutil
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
BRAND = ROOT / "brand"
APP = ROOT / "ios" / "Panko"
ASSETS = APP / "Assets.xcassets"

# Same order and ids as `AppAccent` (Theme.swift). The first one is the primary icon.
ACCENTS = ["peach", "apricot", "butter", "pistachio", "mint", "sky", "lavender", "blush", "coral"]
PRIMARY = "apricot"
INFO = {"author": "xcode", "version": 1}


def icon_set_name(accent: str) -> str:
    return "AppIcon" if accent == PRIMARY else f"AppIcon-{accent}"


def write_json(path: Path, data: dict) -> None:
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")


def opaque(img: Image.Image, background=(0, 0, 0)) -> Image.Image:
    """Flattens onto an opaque background (iOS icons can't have alpha)."""
    img = img.convert("RGBA")
    base = Image.new("RGBA", img.size, background + (255,))
    base.alpha_composite(img)
    return base.convert("RGB")


# Dark mode: transparent background (iOS adds its black gradient, as for other apps), croquette and hat
# as-is and sparkles tinted with the accent at 65%.
SPARKLE = (0xFD, 0xF5, 0xEC)          # fill of `layers/sparkles.svg`
SPARKLE_TINT = 0.65
SYSTEM_DARK = ("#202020", "#0D0D0D")  # gradient of the system's dark icons (for thumbnails and Liquid Glass)


# Margin: the drawing is shrunk relative to the full-bleed logo so it breathes inside the icon.
ART_SCALE = 0.88


def padded(art: Image.Image) -> Image.Image:
    """Shrinks the drawing (transparent, 1024) around the center."""
    side = round(1024 * ART_SCALE)
    out = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
    out.alpha_composite(art.convert("RGBA").resize((side, side), Image.LANCZOS), ((1024 - side) // 2,) * 2)
    return out


def light_background(stops: list[str]) -> Image.Image:
    """Light accent gradient (6 evenly spaced stops, nearly vertical)."""
    cols = [tuple(int(h[i:i + 2], 16) for i in (1, 3, 5)) for h in stops]
    # The gradient goes from y=145.5 to y=781.1 in logo space; the icon box, from 147.8 to 778.85.
    y0, y1, top, size = 145.5, 781.1, 147.8, 631.05
    col = Image.new("RGBA", (1, 1024))
    for y in range(1024):
        t = min(max((top + (y + 0.5) / 1024 * size - y0) / (y1 - y0), 0), 1) * (len(cols) - 1)
        i = min(int(t), len(cols) - 2)
        f = t - i
        col.putpixel((0, y), tuple(round(a + (b - a) * f) for a, b in zip(cols[i], cols[i + 1])) + (255,))
    return col.resize((1024, 1024))


def light_icon(stops: list[str]) -> Image.Image:
    img = light_background(stops)
    img.alpha_composite(padded(Image.open(BRAND / "icon-transparent.png")))
    return img


def sparkle_dark(accent_hex: str) -> tuple[int, int, int]:
    h = accent_hex.lstrip("#")
    acc = [int(h[i:i + 2], 16) for i in (0, 2, 4)]
    return tuple(round(s * (1 - SPARKLE_TINT) + s * a / 255 * SPARKLE_TINT) for s, a in zip(SPARKLE, acc))


def dark_art(accent_hex: str) -> Image.Image:
    """Dark icon drawing over transparent."""
    art = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
    for name in ("croquette", "hat"):
        art.alpha_composite(Image.open(BRAND / "layers" / f"{name}.png").convert("RGBA").resize((1024, 1024), Image.LANCZOS))
    spark = Image.open(BRAND / "layers" / "sparkles.png").convert("RGBA").resize((1024, 1024), Image.LANCZOS)
    solid = Image.new("RGBA", spark.size, sparkle_dark(accent_hex) + (255,))
    solid.putalpha(spark.getchannel("A"))
    art.alpha_composite(solid)
    return padded(art)


def system_dark_background() -> Image.Image:
    top, bottom = (tuple(int(h[i:i + 2], 16) for i in (1, 3, 5)) for h in SYSTEM_DARK)
    grad = Image.new("RGBA", (1, 1024))
    for y in range(1024):
        t = y / 1023
        grad.putpixel((0, y), tuple(round(a + (b - a) * t) for a, b in zip(top, bottom)) + (255,))
    return grad.resize((1024, 1024))


def tinted_icon() -> Image.Image:
    """The "tinted" variant: the drawing in grays over black. iOS uses the luminance and applies the tint."""
    return opaque(padded(Image.open(BRAND / "icon-tinted.png"))).convert("L").convert("RGB")


def write_appiconset(accent: str, tinted: Image.Image, accent_hex: str, stops: list[str]) -> None:
    folder = ASSETS / f"{icon_set_name(accent)}.appiconset"
    if folder.exists():
        shutil.rmtree(folder)
    folder.mkdir(parents=True)
    opaque(light_icon(stops)).save(folder / "icon-light.png", optimize=True)
    dark_art(accent_hex).save(folder / "icon-dark.png", optimize=True)
    tinted.save(folder / "icon-tinted.png", optimize=True)
    base = {"idiom": "universal", "platform": "ios", "size": "1024x1024"}
    write_json(folder / "Contents.json", {
        "images": [
            {"filename": "icon-light.png", **base},
            {"appearances": [{"appearance": "luminosity", "value": "dark"}], "filename": "icon-dark.png", **base},
            {"appearances": [{"appearance": "luminosity", "value": "tinted"}], "filename": "icon-tinted.png", **base},
        ],
        "info": INFO,
    })


def write_preview(accent: str, accent_hex: str, stops: list[str]) -> None:
    """Thumbnail for the color picker (Settings → App color)."""
    folder = ASSETS / f"AppIconPreview-{accent}.imageset"
    if folder.exists():
        shutil.rmtree(folder)
    folder.mkdir(parents=True)
    side = 192  # 64 pt @3x
    opaque(light_icon(stops)).resize((side, side), Image.LANCZOS) \
        .save(folder / "preview-light.png", optimize=True)
    dark = system_dark_background()
    dark.alpha_composite(dark_art(accent_hex))
    dark.convert("RGB").resize((side, side), Image.LANCZOS).save(folder / "preview-dark.png", optimize=True)
    write_json(folder / "Contents.json", {
        "images": [
            {"filename": "preview-light.png", "idiom": "universal"},
            {"appearances": [{"appearance": "luminosity", "value": "dark"}], "filename": "preview-dark.png", "idiom": "universal"},
        ],
        "info": INFO,
    })


def srgb(hex_color: str) -> str:
    h = hex_color.lstrip("#")
    r, g, b = (int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))
    return f"srgb:{r:.5f},{g:.5f},{b:.5f},1.00000"


def layer_svg(name: str) -> str:
    """The layers share the full-bleed icon's viewBox; they're fitted to 1024 pt (the Icon Composer canvas)."""
    svg = (BRAND / "layers" / f"{name}.svg").read_text()
    return re.sub(r'width="[^"]*" height="[^"]*"', 'width="1024" height="1024"', svg, count=1)


def write_icon_document(accent: str, colors: dict) -> None:
    """Icon Composer document: accent gradient background (light/dark) and three glass layers."""
    folder = APP / f"{icon_set_name(accent)}.icon"
    if folder.exists():
        shutil.rmtree(folder)
    (folder / "Assets").mkdir(parents=True)
    for name in ("croquette", "hat", "sparkles"):
        (folder / "Assets" / f"{name}.svg").write_text(layer_svg(name))

    def gradient(stops: list[str]) -> dict:
        # Icon Composer only supports 2-stop gradients: first and last of the background's 6.
        return {"linear-gradient": [srgb(stops[0]), srgb(stops[-1])],
                "orientation": {"start": {"x": 0.5, "y": 0}, "stop": {"x": 0.5, "y": 1}}}

    def group(layer: str, translucency: float) -> dict:
        entry = {"glass": True, "image-name": f"{layer}.svg", "name": layer}
        if layer == "sparkles":
            r, g, b = sparkle_dark(colors["light"][1])
            entry["fill-specializations"] = [
                {"appearance": "dark", "value": {"solid": f"srgb:{r / 255:.5f},{g / 255:.5f},{b / 255:.5f},1.00000"}},
            ]
        return {
            "layers": [entry],
            "position": {"scale": ART_SCALE, "translation-in-points": [0, 0]},
            "shadow": {"kind": "neutral", "opacity": 0.5},
            "translucency": {"enabled": translucency > 0, "value": translucency},
        }

    write_json(folder / "icon.json", {
        "fill-specializations": [
            {"value": gradient(colors["light"])},
            {"appearance": "dark", "value": gradient(list(SYSTEM_DARK))},
        ],
        # The first group sits in front.
        "groups": [group("sparkles", 0.3), group("hat", 0.3), group("croquette", 0)],
        "supported-platforms": {"squares": ["iOS"]},
    })


def remove_obsolete() -> None:
    """Drops the generated icon assets of accents no longer in `ACCENTS`."""
    keep = {icon_set_name(a) for a in ACCENTS}
    stale = [p for p in ASSETS.glob("AppIcon*.appiconset") if p.stem not in keep]
    stale += [p for p in APP.glob("AppIcon*.icon") if p.stem not in keep]
    stale += [p for p in ASSETS.glob("AppIconPreview-*.imageset") if p.stem.removeprefix("AppIconPreview-") not in ACCENTS]
    for path in stale:
        shutil.rmtree(path)


def main() -> None:
    colors = json.loads((BRAND / "accents.json").read_text())
    if "--prune" in sys.argv:
        remove_obsolete()
    tinted = tinted_icon()
    for accent in ACCENTS:
        write_appiconset(accent, tinted, colors[accent]["light"][1], colors[accent]["light"])
        write_preview(accent, colors[accent]["light"][1], colors[accent]["light"])
        write_icon_document(accent, colors[accent])
    print("Generated icons:", ", ".join(icon_set_name(a) for a in ACCENTS))


if __name__ == "__main__":
    main()
