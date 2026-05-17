"""Render the Velvet brand mark to build/icon.ico (multi-size).

Brand spec:
  - Rounded square, 22% corner radius
  - Diagonal gradient: #b47ad9 → #c9a063 (mauve to bronze, 135deg)
  - Inner V stroke (bold) in white
  - Inner V echo at 55% opacity for a subtle layered feel
  - Soft inner top highlight + bottom shadow for depth
"""
from __future__ import annotations
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

OUT = Path(__file__).parent.parent / "build" / "icon.ico"
PNG_OUT = Path(__file__).parent.parent / "build" / "icon.png"

# Slightly punchier than the on-screen swatches — small icons need more chroma
# to register against the desktop chrome.
MAUVE = (0xB7, 0x6E, 0xE8)
BRONZE = (0xE2, 0xA4, 0x52)
WHITE = (255, 255, 255)


def lerp(a: int, b: int, t: float) -> int:
    return round(a + (b - a) * t)


def render(size: int) -> Image.Image:
    """Render a single resolution of the mark."""
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))

    # 1. Diagonal gradient surface (full square)
    grad = Image.new("RGBA", (size, size))
    px = grad.load()
    for y in range(size):
        for x in range(size):
            t = (x + y) / (2 * (size - 1))
            r = lerp(MAUVE[0], BRONZE[0], t)
            g = lerp(MAUVE[1], BRONZE[1], t)
            b = lerp(MAUVE[2], BRONZE[2], t)
            px[x, y] = (r, g, b, 255)

    # 2. Rounded mask
    radius = round(size * 0.22)
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        (0, 0, size - 1, size - 1), radius=radius, fill=255
    )
    grad.putalpha(mask)
    img.paste(grad, (0, 0), grad)

    # 3. Hairline rim highlight along the top edge — keeps it glassy without
    #    washing the gradient with a gloss panel.
    if size >= 48:
        rim = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        rd = ImageDraw.Draw(rim)
        rim_w = max(1, round(size * 0.012))
        rd.rounded_rectangle(
            (rim_w, rim_w, size - 1 - rim_w, size - 1 - rim_w),
            radius=max(1, radius - rim_w),
            outline=(255, 255, 255, 70),
            width=rim_w,
        )
        clipped = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        clipped.paste(rim, (0, 0), mask)
        img = Image.alpha_composite(img, clipped)

    # 4. Bottom shadow band — adds weight, keeps the mark grounded.
    if size >= 48:
        sh = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        sd = ImageDraw.Draw(sh)
        sd.rounded_rectangle(
            (0, int(size * 0.72), size - 1, size - 1),
            radius=radius,
            fill=(0, 0, 0, 95),
        )
        sh = sh.filter(ImageFilter.GaussianBlur(size * 0.06))
        clipped = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        clipped.paste(sh, (0, 0), mask)
        img = Image.alpha_composite(img, clipped)

    # 5. Outer V (bold). Original SVG path on a 32-unit grid:
    #    M5 6 → 16 26 → 27 6
    s = size / 32
    sw_outer = max(3, round(3.1 * s))
    p_outer = [(5 * s, 6.5 * s), (16 * s, 26 * s), (27 * s, 6.5 * s)]

    sw_inner = max(2, round(2.0 * s))
    p_inner = [(11 * s, 6.5 * s), (16 * s, 16 * s), (21 * s, 6.5 * s)]

    overlay = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    od = ImageDraw.Draw(overlay)
    # Inner echo first so the outer overlaps cleanly
    od.line(p_inner, fill=(255, 255, 255, 140), width=sw_inner, joint="curve")
    # End caps for inner echo
    half_i = sw_inner / 2
    for x, y in p_inner:
        od.ellipse(
            (x - half_i, y - half_i, x + half_i, y + half_i),
            fill=(255, 255, 255, 140),
        )

    od.line(p_outer, fill=(255, 255, 255, 255), width=sw_outer, joint="curve")
    half_o = sw_outer / 2
    for x, y in p_outer:
        od.ellipse(
            (x - half_o, y - half_o, x + half_o, y + half_o),
            fill=(255, 255, 255, 255),
        )

    img = Image.alpha_composite(img, overlay)
    return img


def main() -> int:
    sizes = [16, 24, 32, 48, 64, 128, 256]
    print(f"==> Rendering {len(sizes)} resolutions")
    base = render(256)
    PNG_OUT.parent.mkdir(parents=True, exist_ok=True)
    base.save(PNG_OUT, format="PNG")
    print(f"  saved: {PNG_OUT.relative_to(Path(__file__).parent.parent)}")

    # Render each size individually for crisp small icons (PIL ICO downscaler is
    # OK at small sizes but a re-render avoids bilinear muddiness on the V).
    images: list[Image.Image] = []
    for s in sizes:
        # Render at 4x then downsample for tiny sizes to keep edges crisp;
        # render at native size for ≥64 so we don't bloat memory.
        if s < 64:
            big = render(s * 4).resize((s, s), Image.Resampling.LANCZOS)
            images.append(big)
        else:
            images.append(render(s))

    # PIL writes a multi-resolution ICO when given `sizes=`. Pass the largest
    # PNG and let it embed all variants from the `images` list via append_images
    # workaround: we save the largest with sizes argument so PIL emits the set.
    OUT.parent.mkdir(parents=True, exist_ok=True)
    base.save(
        OUT,
        format="ICO",
        sizes=[(s, s) for s in sizes],
    )
    print(f"  saved: {OUT.relative_to(Path(__file__).parent.parent)}")
    print(f"  size:  {OUT.stat().st_size / 1024:.1f} KB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
