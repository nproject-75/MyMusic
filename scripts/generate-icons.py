#!/usr/bin/env python3
"""Generate the MyMusic app icon set (PWA + favicon artwork).

Usage: python3 scripts/generate-icons.py
Requires Pillow. Outputs PNGs into public/icons/.
"""
from __future__ import annotations

import math
import os

from PIL import Image, ImageDraw, ImageFilter

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "icons")
os.makedirs(OUT, exist_ok=True)

ACCENT = (255, 64, 96)
ACCENT_2 = (255, 150, 90)
INK = (10, 10, 14)


def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def vertical_gradient(size, top, bottom):
    img = Image.new("RGB", (size, size))
    d = ImageDraw.Draw(img)
    for y in range(size):
        d.line([(0, y), (size, y)], fill=lerp(top, bottom, y / max(1, size - 1)))
    return img


def rounded_mask(size, radius):
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=255)
    return mask


def make_icon(size: int, maskable: bool = False) -> Image.Image:
    """Build one icon. Maskable icons keep all art inside the inner 80% safe zone."""
    scale = 4
    S = size * scale
    base = vertical_gradient(S, (26, 22, 34), (7, 7, 10)).convert("RGBA")

    # Ambient colour bloom behind the mark.
    glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    cx, cy = S * 0.5, S * 0.56
    for i in range(28, 0, -1):
        r = S * 0.52 * (i / 28)
        alpha = int(9 * (1 - i / 28) ** 1.2) + 2
        gd.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(*ACCENT, alpha))
    glow = glow.filter(ImageFilter.GaussianBlur(S * 0.03))
    base = Image.alpha_composite(base, glow)

    # Waveform mark: symmetric rounded bars with a coral gradient.
    art = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ad = ImageDraw.Draw(art)
    bars = [0.28, 0.46, 0.68, 0.92, 0.7, 0.5, 0.32]
    bar_w = S * 0.072
    gap = S * 0.045
    total_w = len(bars) * bar_w + (len(bars) - 1) * gap
    start_x = (S - total_w) / 2
    max_h = S * (0.44 if not maskable else 0.38)
    for i, h in enumerate(bars):
        x0 = start_x + i * (bar_w + gap)
        bh = max_h * (h if not maskable else h * 0.9)
        y0 = cy - bh / 2
        grad = vertical_gradient(1, ACCENT_2, ACCENT)
        # per-bar gradient drawn by stacking thin rows
        bar = Image.new("RGBA", (int(bar_w), int(bh)), (0, 0, 0, 0))
        bd = ImageDraw.Draw(bar)
        for y in range(int(bh)):
            bd.line([(0, y), (int(bar_w), y)], fill=(*lerp(ACCENT_2, ACCENT, y / max(1, bh - 1)), 255))
        mask = Image.new("L", (int(bar_w), int(bh)), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, int(bar_w) - 1, int(bh) - 1], radius=bar_w / 2, fill=255)
        art.paste(bar, (int(x0), int(y0)), mask)

    # Soft drop shadow under the mark.
    shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    shadow.paste(art, (0, int(S * 0.012)), art)
    shadow = shadow.filter(ImageFilter.GaussianBlur(S * 0.02))
    shadow.putalpha(shadow.getchannel("A").point(lambda a: int(a * 0.55)))
    base = Image.alpha_composite(base, shadow)
    base = Image.alpha_composite(base, art)

    if not maskable:
        radius = int(S * 0.235)
        mask_img = rounded_mask(S, radius)
        out = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        out.paste(base, (0, 0), mask_img)
        # hairline highlight along the top edge for a glassy feel
        hl = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        ImageDraw.Draw(hl).rounded_rectangle(
            [1, 1, S - 2, S - 2], radius=radius, outline=(255, 255, 255, 26), width=max(2, int(S * 0.004))
        )
        out = Image.alpha_composite(out, hl)
    else:
        out = base

    return out.resize((size, size), Image.LANCZOS)


def main():
    make_icon(192).save(os.path.join(OUT, "icon-192.png"))
    make_icon(512).save(os.path.join(OUT, "icon-512.png"))
    make_icon(512, maskable=True).save(os.path.join(OUT, "icon-maskable-512.png"))
    make_icon(180).save(os.path.join(OUT, "apple-touch-icon.png"))
    make_icon(32).save(os.path.join(OUT, "favicon-32.png"))

    # favicon.svg mirrors the same artwork with vector shapes.
    svg = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#1c1724"/><stop offset="1" stop-color="#07070a"/>
    </linearGradient>
    <linearGradient id="bar" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ff965a"/><stop offset="1" stop-color="#ff4060"/>
    </linearGradient>
    <radialGradient id="glow" cx="50%" cy="56%" r="52%">
      <stop offset="0" stop-color="#ff4060" stop-opacity=".38"/><stop offset="1" stop-color="#ff4060" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="512" height="512" rx="120" fill="url(#bg)"/>
  <rect width="512" height="512" rx="120" fill="url(#glow)"/>
  <g fill="url(#bar)">
    <rect x="118" y="203" width="37" height="106" rx="18.5"/>
    <rect x="169" y="166" width="37" height="180" rx="18.5"/>
    <rect x="220" y="122" width="37" height="268" rx="18.5"/>
    <rect x="271" y="146" width="37" height="220" rx="18.5"/>
    <rect x="322" y="183" width="37" height="146" rx="18.5"/>
    <rect x="373" y="207" width="37" height="98" rx="18.5"/>
  </g>
  <rect x="1" y="1" width="510" height="510" rx="119" fill="none" stroke="#fff" stroke-opacity=".1" stroke-width="2"/>
</svg>
"""
    with open(os.path.join(OUT, "..", "favicon.svg"), "w") as f:
        f.write(svg)
    print("icons written to", OUT)


if __name__ == "__main__":
    main()
