# Vellum Code — landing page

A self-contained marketing page for Vellum Code. No build step, no
dependencies, no framework: three files you can open by double-clicking
`index.html`.

```
landing/
├── index.html   # structure + all English copy
├── styles.css   # the design system (lifted from the app's own tokens)
├── script.js    # theme + language switching, the hero turn, page chrome
└── README.md
```

## Run it

Just open `index.html` in a browser. For a local server (nicer for the
font loading and the clipboard API on the copy buttons):

```bash
npx serve landing        # or: python -m http.server -d landing 8080
```

`file://` works fine too — the only things that need a secure context are
the "copy command" buttons, and those fall back to `execCommand('copy')`.

## It is not a separate design language

The page deliberately speaks the app's own visual language rather than
inventing a marketing skin over it. Everything comes from
`src/renderer/src/styles/globals.css` and `tailwind.config.mjs`:

| App source | Landing page |
|---|---|
| `[data-theme]` RGB token sets | the same three themes, same values |
| graphite / paper / ink | the theme switcher in the nav |
| Geist · Geist Mono · Newsreader | `--font-sans` / `--font-mono` / `--font-editorial` |
| monochrome rule — *accent = the theme's strongest ink* | every CTA, the scroll bar, the context ring |
| `success` / `warning` / `danger` | status only: verdict chips, diff lines, the danger gate |
| `media/sidebar-icon.svg` | the brand mark, inlined as an SVG symbol |
| `rounded-*` scale (5px → 32px) | `--r-sm` → `--r-3xl` |
| `cubic-bezier(.22, 1, .36, 1)` | `--ease`, used for every transition |
| `.vellum/caret-pulse`, `shimmer`, `rail-pulse` | the caret, the composer thinking line, the live dot |
| lucide-react icons | an inline stroked SVG sprite |

The hero is a rebuild of the actual **Agents Window** — sidebar, chat
column, right tool rail — not a screenshot. It replays a real turn:
a tool call, a SEARCH/REPLACE hunk writing itself in line by line, a
test run, then the proof chips and the "N files changed" chip. `Replay`
restarts it; it does not autoplay twice.

Above it, the intro is its own full-height screen (`100svh` minus the nav)
with the headline block centred on the *viewport*, not on the band the
translucent nav happens to leave behind — so the Agents Window starts
below the fold and a scroll cue says so. The headline types itself out:
`build()` freezes each line into one span per glyph, hidden by opacity
rather than removed from the flow, which reserves the line's final width
before the first character lands. Nothing reflows as the text arrives, the
two lines never shuffle sideways, and the underline has a stable box to
sweep across. Switching language re-types the new copy. With
`prefers-reduced-motion`, or with script disabled, the finished headline
and its underline are simply there.

## Language

English is the authored source of truth in `index.html` — the page is
complete and indexable without JavaScript. Every translatable node carries
a `data-i18n` key; on boot `script.js` snapshots the English `innerHTML`,
so a missing Turkish key falls back to English instead of blanking the
node. Turkish lives in the `TR` dictionary at the top of `script.js`.

To add a language: add a dictionary, then one `<button data-lang-set="…">`.
Nothing else changes.

## Theming

`data-theme="graphite"` is the default and matches the app's dark default.
The choice is persisted in `localStorage`, and `meta[name=theme-color]`
follows it. Adding a theme means adding one `[data-theme="…"]` block to
`styles.css` with the app's token values plus `--accent` / `--accent-ink`.

## Notes

- Responsive down to 360px. The mockup drops the sidebar and rail below
  860px and trims the turn to its load-bearing beats.
- Progressive enhancement: every hidden-until-revealed state is gated on
  `html.js`, which an inline head script sets (and drops again if
  `script.js` never boots). With script disabled or blocked, the page — and
  the finished hero turn — render in full. Verified in all three states.
- Reveals are driven by one rAF-throttled scroll pass rather than an
  IntersectionObserver, so an anchor jump that skips a run of sections
  still reveals them instead of leaving a blank band.
- `prefers-reduced-motion: reduce` shows the finished turn immediately and
  disables every transition.
- The page is static and dependency-free, so it can be dropped onto GitHub
  Pages, Netlify, or Vercel as-is.
- Copy is written from `README.md`, `last2days.md`, and `CHANGELOG.md`
  (v0.1.62). Update the version badges — and the stats strip — when the
  numbers move.
