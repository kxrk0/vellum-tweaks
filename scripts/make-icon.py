"""The app icon is the brand slab: the theme's strongest ink with the V cut out."""
from PIL import Image, ImageDraw
import os
ROOT = 'C:/Users/oguz/Desktop/vellum-tweaks/build/'
SIZE = 1024
SLAB = (233, 231, 227, 255)   # --text-primary #E9E7E3
INK = (21, 21, 21, 255)       # --bg-base #151515
# Same path as BrandMark / the web mark, in a 32-unit box: M4 5 L10 5 L16 19 L22 5 L28 5 L16 27 Z
V = [(4, 5), (10, 5), (16, 19), (22, 5), (28, 5), (16, 27)]

def render(size: int, scale: int = 4) -> Image.Image:
    s = size * scale
    im = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([0, 0, s - 1, s - 1], radius=round(s * 0.22), fill=SLAB)
    glyph = s * 0.72
    off = (s - glyph) / 2
    pts = [(off + x / 32 * glyph, off + y / 32 * glyph) for x, y in V]
    d.polygon(pts, fill=INK)
    return im.resize((size, size), Image.LANCZOS)

master = render(SIZE)
master.save(ROOT + 'icon.png')
os.makedirs(ROOT + 'icons', exist_ok=True)
for s in [16, 32, 48, 64, 128, 256, 512, 1024]:
    render(s).save(ROOT + f'icons/{s}x{s}.png')
master.save(ROOT + 'icon.ico', sizes=[(256, 256), (128, 128), (96, 96), (64, 64), (48, 48), (32, 32), (16, 16)])
master.save(ROOT + 'icon.icns')
svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <rect width="1024" height="1024" rx="{round(1024 * 0.22)}" fill="#E9E7E3"/>
  <!-- The brand V: the same path as the renderer's BrandMark, at 72% of the slab. -->
  <g transform="translate({(1024 - 1024 * 0.72) / 2:.1f} {(1024 - 1024 * 0.72) / 2:.1f}) scale({1024 * 0.72 / 32:.3f})">
    <path d="M4 5 L10 5 L16 19 L22 5 L28 5 L16 27 Z" fill="#151515"/>
  </g>
</svg>
'''
open(ROOT + 'icon.svg', 'w', encoding='utf-8').write(svg)
readme = '''# Brand assets

Generated, not drawn by hand: `scripts/make-icon.py` renders the brand slab —
the theme's strongest ink (#E9E7E3) with the V cut out in the canvas ink
(#151515), the same path as the renderer's `BrandMark` — into every size the
three platforms want.

- `icon.png` — 1024×1024 master
- `icon.ico` — Windows (256 … 16)
- `icon.icns` — macOS
- `icons/` — Linux, 16 … 1024
- `icon.svg` — the source shape

Re-run `python scripts/make-icon.py` after changing the mark.
'''
open(ROOT + 'ICON_README.md', 'w', encoding='utf-8').write(readme)
if os.path.exists(ROOT + 'icon.png.placeholder'):
    os.remove(ROOT + 'icon.png.placeholder')
print('icons written')
