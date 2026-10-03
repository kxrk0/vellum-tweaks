# Handoff — where the work stands

The current picture for the next session, not a history. Why a decision was
made lives in `docs/engineering-log.md`; the map and rules in `CLAUDE.md`.

## State (2026-10-04)

- Released: **v0.4.21** is live on `updates.vellumcode.com` and tagged on origin.
- Committed locally, **not released, not pushed**: the v0.4.22 wave (four
  commits after `chore(release): v0.4.21`) — provider settings, hook templates,
  composer labels and appearance choices translated; the i18n guard reads files
  that import the dictionary, data literals, and skips comments; bench scenes
  for every settings tab and the onboarding wizard. `package.json` is already
  bumped to 0.4.22 (uncommitted, with `CLAUDE.md`'s version line).
- Blocked on: gh's token is invalid (`gh auth status` → "The token in default is
  invalid"). The release preflight refuses without it, and nothing is built.

## Resume

1. The user runs `! gh auth login -h github.com` and `! gh auth setup-git`.
2. `npm run release` (preflight → changelog → build → installer → signed feed →
   archive). It is ~10 minutes; on this machine the background job has been
   killed twice for low memory, so check free memory first (two Expo servers
   from `C:\Users\oguz\Desktop\mobilegame` hold ~1.7 GB — the user's, not ours).
   A killed run publishes nothing; reset `CHANGELOG.md` before retrying or the
   section is written twice.
3. Then: commit `CHANGELOG.md` + `package.json` + `package-lock.json` +
   `CLAUDE.md` as `chore(release): v0.4.22`, move the local tag onto that
   commit (`git tag -f v0.4.22 HEAD`), push `main` and the tag with
   `GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never`.

## Open threads

- **Seven settings tabs not seen**: account, general, permission-rules,
  spend-limits, memory, plugins, git crash in the bench because `proxyApi`
  answers `[]` where they read objects (`license.getStatus`, `index.getStatus`,
  `permissionRules.getAll`, `spend.getStatus`, `memory.list`,
  `marketplace.fetch`, the GitHub tab's connection). Give the settings scene
  realistic answers in `preview.tsx`, shoot, fix what is crooked or English.
- **Onboarding**: only step 1 was looked at; steps 2–6 need shots (the wizard
  keeps its step internally — click through with Playwright).
- **Session-switch freeze**: the loading mark is CSS now; whether the main
  thread is the blocker is measured by `[workspace] setRoot held the main
  thread … ms` in `main.log` — read it after the user has switched chats.
- **i18n guard**: needs two words; single-word buttons ("Save") are only found
  by shots.
- **Bundle**: 2340 / 2350 kB. The next large renderer addition needs a budget
  decision.

## How to look at UI (no Electron)

`npx vite --config vite.bench.config.ts` (port 5199), then headless Chromium
with `executablePath` pointing at
`%LOCALAPPDATA%/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-win64/chrome-headless-shell.exe`
on `http://localhost:5199/preview.html?c=<scene>[&s=…]`. Scenes include `app`
(`&s=chat`), `settings&s=<tab>`, `onboarding`, `taskdiff`, `sentinel`,
`marginalia`, `compacted`, `attention`. Set `document.documentElement.dataset.theme
= 'light'` for the light theme. Stop the bench server before a release.

## Working agreements

- Turkish, short. Code, commits, comments English.
- No approval needed to commit, push, release; an accepted plan runs to its end.
- Never launch Electron yourself (it takes the user's focus). Verify with
  typecheck, `npm test`, `npm run test:web`, the bench shots, the CLI.
- Never force-push; never regenerate `~/.vellum-release/update-signing-key.pem`;
  a guard a script raises is fixed, never bypassed.
- Subagents: Haiku, reading only.
- One deliberately red test: `legal-accuracy.test.ts` (the controller's real
  name is a placeholder until the user supplies it).
