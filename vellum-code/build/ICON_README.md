# Brand assets

Replace the placeholder files with real renders before shipping:

- `icon.png` — 1024×1024 master PNG (charcoal #1a1a1a bg, white "V" glyph)
- `icon.icns` — generated from icon.png via `iconutil -c icns icon.iconset`
- `icon.ico` — generated from icon.png via ImageMagick: `magick icon.png -define icon:auto-resize=256,128,96,64,48,32,16 icon.ico`
- `icons/` — folder with 16/32/48/64/128/256/512/1024 px PNGs for Linux

To generate from a single source PNG on macOS/Linux with imagemagick:

    magick icon.png -resize 1024x1024 icon.png
    mkdir icons && for s in 16 32 48 64 128 256 512 1024; do magick icon.png -resize ${s}x${s} icons/${s}x${s}.png; done
    magick icon.png -define icon:auto-resize=256,128,96,64,48,32,16 icon.ico
