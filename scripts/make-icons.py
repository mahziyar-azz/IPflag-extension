#!/usr/bin/env python3
"""
Generate the extension's default toolbar icon (globe) and store icons.

The glyph is a ring + equator + central meridian + two parallels. Stroke width
is derived from the *output* size (not the supersampled canvas), otherwise the
lines dissolve into a plain blue disc at 16 px.

Usage: python3 scripts/make-icons.py
"""

import os

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ICONS = os.path.join(ROOT, "assets", "icons")
SS = 1024  # supersample canvas
BLUE_TOP = (96, 165, 250)     # #60A5FA
BLUE_BOTTOM = (29, 78, 216)   # #1D4ED8
WHITE = (255, 255, 255, 255)


def vertical_gradient(size, top, bottom):
    img = Image.new("RGB", (1, size))
    for y in range(size):
        t = y / max(1, size - 1)
        img.putpixel((0, y), tuple(round(top[i] + (bottom[i] - top[i]) * t) for i in range(3)))
    return img.resize((size, size)).convert("RGBA")


def draw_globe(size):
    s = SS
    cx = cy = s / 2.0
    r = s * 0.455
    # Stroke sized in output pixels, then scaled up into the supersampled canvas.
    stroke = max(1.25, size * 0.062) * (s / size)

    disc = Image.new("L", (s, s), 0)
    ImageDraw.Draw(disc).ellipse((cx - r, cy - r, cx + r, cy + r), fill=255)

    icon = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    icon.paste(vertical_gradient(s, BLUE_TOP, BLUE_BOTTOM), (0, 0), disc)

    lines = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(lines)
    d.ellipse((cx - r, cy - r, cx + r, cy + r), outline=WHITE, width=round(stroke))
    d.line((cx - r, cy, cx + r, cy), fill=WHITE, width=round(stroke))
    d.ellipse((cx - 0.50 * r, cy - r, cx + 0.50 * r, cy + r), outline=WHITE, width=round(stroke))
    for y_off, half_h in ((-0.52 * r, 0.13 * r), (0.52 * r, 0.13 * r)):
        y = cy + y_off
        half_w = (max(0.0, r * r - y_off * y_off)) ** 0.5
        d.ellipse((cx - half_w, y - half_h, cx + half_w, y + half_h), outline=WHITE, width=round(stroke))

    icon.alpha_composite(Image.composite(lines, Image.new("RGBA", (s, s), (0, 0, 0, 0)), disc))

    out = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    out.paste(icon, (0, 0), disc)
    return out.resize((size, size), Image.LANCZOS)



AMBER = (245, 179, 1, 255)      # #F5B301 warning fill
WARN_RED = (217, 45, 32, 255)   # #D92D20 border
WARN_INK = (122, 39, 26, 255)   # #7A271A exclamation (dark enough to read on amber)


def draw_warning(size):
    """Yellow warning triangle with a red rim and a dark exclamation mark.

    Replaces the country flag in the toolbar when every API provider fails, so it
    has to stay legible at 16 px: thick rim, high-contrast mark, transparent
    corners.
    """
    s = SS
    k = s / float(size)                     # output px -> canvas px
    border = max(1.1, size * 0.085) * k

    # Inset so the centred stroke never bleeds past the canvas edge.
    apex = (0.5 * s, (0.10 * size + 0.5 * size * 0.085) * k)
    left = (0.045 * s + 0.4 * border, 0.885 * s - 0.3 * border)
    right = (0.955 * s - 0.4 * border, 0.885 * s - 0.3 * border)

    mask = Image.new("L", (s, s), 0)
    md = ImageDraw.Draw(mask)
    path = [apex, right, left, apex]
    md.polygon([apex, right, left], fill=255)

    icon = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    icon.paste(Image.new("RGBA", (s, s), AMBER), (0, 0), mask)

    rim = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    rd = ImageDraw.Draw(rim)
    rd.line(path, fill=WARN_RED, width=int(round(border)), joint="curve")
    rd.line([path[-1], path[0]], fill=WARN_RED, width=int(round(border)), joint="curve")
    icon.alpha_composite(Image.composite(rim, Image.new("RGBA", (s, s), (0, 0, 0, 0)), mask))

    # Exclamation mark, drawn over the fill.
    ink = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    idr = ImageDraw.Draw(ink)
    bar_w = max(1.0, size * 0.095) * k
    bar_top, bar_bottom = 0.365 * s, 0.655 * s
    idr.rounded_rectangle(
        (0.5 * s - bar_w / 2, bar_top, 0.5 * s + bar_w / 2, bar_bottom),
        radius=bar_w / 2, fill=WARN_INK,
    )
    dot_r = max(0.9, size * 0.058) * k
    cy = 0.755 * s
    idr.ellipse((0.5 * s - dot_r, cy - dot_r, 0.5 * s + dot_r, cy + dot_r), fill=WARN_INK)
    icon.alpha_composite(Image.composite(ink, Image.new("RGBA", (s, s), (0, 0, 0, 0)), mask))

    return icon.resize((size, size), Image.LANCZOS)


def main():
    os.makedirs(ICONS, exist_ok=True)
    for size in (16, 32, 48, 128, 256):
        img = draw_globe(size)
        name = "default%d.png" % size
        img.save(os.path.join(ICONS, name), "PNG", optimize=True)
        print("%-14s %dx%d  %d bytes" % (name, size, size, os.path.getsize(os.path.join(ICONS, name))))

    # Warning icon: shown in the toolbar instead of the flag when both APIs fail.
    for size in (16, 32):
        img = draw_warning(size)
        name = "warn%d.png" % size
        img.save(os.path.join(ICONS, name), "PNG", optimize=True)
        print("%-14s %dx%d  %d bytes" % (name, size, size, os.path.getsize(os.path.join(ICONS, name))))


if __name__ == "__main__":
    main()
