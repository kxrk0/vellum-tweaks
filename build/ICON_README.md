# Brand assets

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
