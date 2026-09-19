# DEPLOY.md — domain, VDS and the update feed

Handoff runbook. Written 2026-09-10 mid-setup; the box was built out on
2026-09-11 and the state table below is current. Everything here is decided —
the "Do not" section at the end exists because several of these decisions look
like mistakes until you know why.

Read `CLAUDE.md` for the codebase itself; this file is only the infrastructure.

---

## 1. Where we are

| | State |
|---|---|
| **Domain** | ✅ **`vellumcode.com`** — bought at Cloudflare Registrar, $12.20/yr flat (at-cost, renews at the same price) |
| **DNS** | ✅ three A records live, `@`/`www` proxied, `updates` DNS-only; SSL mode **Full (strict)**, Always Use HTTPS on |
| **VDS** | ✅ **live at `45.133.36.43`** — `VDS L-TR 7GB`, Ubuntu 24.04.5 LTS, 4× Xeon Platinum 8168 @ 2.70 GHz, 6.8 GiB RAM + 3.1 GiB swap, 50 GB NVMe |
| **SSH key** | ✅ installed; password auth is off, key only |
| **TLS** | ✅ real Let's Encrypt certs on all three names (staging proven first, then switched) |
| **Site** | ✅ `landing/` served at `vellumcode.com`, verified through the edge |
| **Feed** | ✅ `updates.vellumcode.com` up and empty — headers and range support proven (§11) |
| **Hardening** | ✅ ufw 22/80/443, fail2ban (sshd jail), unattended-upgrades |
| **Runner** | ✅ **two instances online** — `vellumcode-vds-1` / `-2`, runner 2.337.0, systemd services as `gh-runner`, labels `self-hosted,Linux,X64,vellumcode-vds`. `ci.yml` does not target them yet — see §9 |
| **Code (brand)** | ✅ done — `SITE_URL` is wired, see §7 |
| **Code (feed)** | ✅ `provider: generic` wired, `publish-release.mjs` rewritten — see §8 |
| **CI plan** | ✅ macOS dropped from both workflows, build matrix push-only, the four check jobs on the runners — see §9 |
| **First release** | ✅ **v0.2.0 is live** — 209,238,308-byte installer on the feed, archived to `vellum-code-releases`, tag pushed. §11's proofs pass against it |

The repo working tree has uncommitted changes from the same day (transcript work,
`web_search` fixes, the brand constant). Nothing is committed yet.

### What the box actually looks like now

```
Ubuntu 24.04.5 LTS · kernel 6.8.0-139 · hostname vellumcode · Europe/Istanbul
caddy 2.11.4        systemd, enabled, :80 + :443
node v22.23.2       npm 10.9.8          (NodeSource)
/var/www/site       caddy:caddy 755     index.html, styles.css, script.js
/var/www/updates    caddy:caddy 750     empty — gh-runner cannot even read it
gh-runner           uid 1000, no sudo, no group memberships
  runner1, runner2  actions-runner 2.337.0, both systemd, both online
ufw                 22, 80, 443         fail2ban sshd jail active
```

Verified after registration: `gh-runner` cannot read `/var/www/updates` and
`sudo -l -U gh-runner` reports it may run nothing. That is the §9 split holding.

Certificates live in `/var/lib/caddy/.local/share/caddy/certificates/` — back
that directory up, per §6.

---

## 2. What the VDS has to do — three jobs, one box

1. **Serve the landing page** — `landing/` (three static files, no build step) at `vellumcode.com`
2. **Serve the auto-update feed** — `latest.yml` + installers at `updates.vellumcode.com`
3. **Run a GitHub Actions self-hosted runner** — for the Ubuntu CI jobs, to stop burning Actions minutes

It does **not** build the Electron app for release. That stays on GitHub Actions.

### The VDS that was chosen

`VDS L-TR 7GB` — Datacasa / İstanbul · 7 GB RAM · 4 core Xeon · 50 GB NVMe ·
10 Gbit port · unlimited traffic.

### Pricing — the KDV question is settled

The listed price is **KDV-exclusive**. The crossed-out "indirim öncesi" number is
not a discount at all: it is the same price with KDV added. Two further packages
were checked against the listing and both land on ×1,2 exactly, which settles the
pattern the 7GB row alone only suggested:

| Package | Listed | ×1,2 | Shown crossed-out |
|---|---|---|---|
| `VDS L-TR 5GB` | 194,90 | **233,88** | 233,88 ✓ |
| `VDS L-TR 7GB` | 234,90 | **281,88** | 281,88 ✓ |
| `VDS L-TR 6GB (Ultra)` | 409,90 | **491,88** | 491,88 ✓ |

**Budget 281,88 TL/ay, not 234,90.**

### Why not the Ultra, and why not the 5GB

Do **not** upgrade to `6GB (Ultra)` (Ryzen 9 9950X, 491,88 TL). It is dominated:
**75% more expensive than the 7GB and 1 GB less RAM.** The CPU is not the
constraint — static file serving is network-bound, and the CI jobs that do use
CPU are bounded by RAM first. The old Xeon is roughly a third of the Ryzen's
single-thread speed, so `npm run build` on the runner goes from ~4 min to ~12 —
but self-hosted minutes are free, which was the entire reason for the runner.
Wall clock is an annoyance; the free tier is a bill.

The Ultra only makes sense if this box ever runs `npm run eval` or hosts an
agent. That is not the plan.

The cheaper `5GB` (233,88 TL) is the fallback **if the 7GB is out of stock**, not
a saving to chase. 48 TL/ay buys 2 GB of RAM and 10 GB of disk. The peak is the
`e2e` CI job: `npm ci` → `electron-vite build` (the renderer bundle pulls Monaco,
shiki and mermaid through one rollup process) → `xvfb` → Electron → Playwright.
There is no `--max-old-space-size` anywhere in `package.json`, so Node's default
heap is half of RAM: ~2 GB on the 5GB box, with no headroom. A rollup OOM
surfaces as a mystery CI failure, and finding it costs more than the 576 TL/yr
difference. If you do end up on the 5GB, leave the `e2e` job on GitHub's ubuntu
runner (1× multiplier, cheap) and self-host only typecheck/lint/unit.

`grep`-proof version: **RAM > CPU for this box.**

### Disk — not the deciding spec at any tier

```
Ubuntu base                             ~5   GB
runner _work (node_modules 532 MB)      ~2   GB
~/.cache/electron + electron-builder    ~1,5 GB
Playwright browsers                     ~1   GB
/var/www/updates (10 versions × 184 MB) ~2   GB
                                  total ~12  GB
```

40 GB would be enough; the 7GB package's 50 GB is comfortable. Do not let disk
size drive the choice.

### Capacity — how many users this box carries

Measured, not estimated. From `release/` at v0.1.62:

| Artifact | Size |
|---|---|
| `VellumCodeSetup-x64-0.1.62.exe` | **183,7 MB** |
| `.exe.blockmap` | 188 KB |
| `latest.yml` | 358 B |

The load profile is a **thundering herd**, and that is a property of the code, not
an assumption:

- `AUTO_CHECK_INTERVAL_MS = 5 * 60 * 1000` (`src/main/index.ts:937`), plus checks
  on `powerMonitor` resume, unlock-screen, and window focus
- `autoUpdate: true` is the **default** (`src/main/settings/app-settings.ts:22`),
  and it sets `autoUpdater.autoDownload` (`updater/auto-updater.ts:33`)

So within five minutes of `latest.yml` naming a new version, every running client
begins pulling 183,7 MB unprompted. Size the pipe for the spike, not the average.

At a sustained ~500 Mbit/s (62,5 MB/s) — a fair figure for a shared 10 Gbit port
— each full download occupies 2,9 seconds of pipe:

| Clients online at release | Burst traffic | Time to drain | Monthly (2 releases) |
|---|---|---|---|
| 100 | 18 GB | ~5 min | 37 GB |
| 1.000 | 184 GB | **~49 min** | 367 GB |
| 10.000 | 1,84 TB | ~8 h | 3,7 TB |

Degradation is graceful: the queue lengthens, downloads slow, nothing fails.
A background update that takes 49 minutes to arrive is invisible to the user.

Differential download cuts all of this by roughly 3–5× — electron-updater range-
requests only the changed blocks, and the Electron runtime, which is most of the
183,7 MB, does not change between versions. `compression: maximum` in
`electron-builder.yml` blunts that (compressed blocks shift more), so budget
40–80 MB for a realistic delta rather than the arithmetic ideal. This is also why
§11 tests for a `206`.

Feed polling itself is nothing: 358 B every five minutes is 33 req/s even at
10.000 clients, against a Caddy that does thousands.

**Serving does not need RAM.** Caddy uses `sendfile`; a thousand concurrent
downloads sit under 200 MB. The RAM in this decision is entirely for the CI
runner.

### What actually binds first

Not RAM, not CPU, not disk, not the port. **The fair-use clause behind "Sınırsız
Trafik".** At ~10k users the monthly figure is measured in terabytes, and that is
where an unlimited plan stops being unlimited.

**Ask the provider before paying:** does "Sınırsız Trafik" have a fair-use cap,
and at what number?

### The escape hatch, for when it does bind

Move the installers to **Cloudflare R2**: egress is free, storage is $0,015/GB-month.
Ten retained versions is 1,84 GB — about **$0,03/month** — and bandwidth leaves
the equation entirely.

Move *both* `latest.yml` and the installers, not just the installers. The generic
provider resolves the installer URL relative to the feed URL, so splitting them
across two origins is not the one-line change it looks like. Point
`updates.vellumcode.com` at the bucket and set `Cache-Control` per object to
match §6 (`no-store` on `latest.yml`, `immutable` on the `.exe`).

Not needed today. Written down so the answer exists before the traffic does.

---

## 3. Access

### Public key — paste this into the VDS provider's SSH-key field when ordering

```
ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIL9yBz7n4OtmHO/mpqA0fEsK8+BqJkYqLl4dj93nVGdB vellumcode-vds
```

Fingerprint: `SHA256:tQEDDQxXXpBhkL+rcW2wA/Yg3jRyBxQ2wpB4fhmnFhc`

### Private key

`C:\Users\oguz\.ssh\vellumcode_vds` — on the Windows machine, never in this repo.

**It has no passphrase, deliberately.** An agent cannot answer an interactive
prompt, so a passphrase would make the key unusable non-interactively. It opens
this one server and nothing else. After the setup is finished, consider adding a
second passphrase-protected key for the owner's own use and removing this one
from `authorized_keys`.

### What the machine has

- `ssh`, `scp`, `sftp`, `ssh-keygen` — Windows OpenSSH 9.5 at `C:\Windows\System32\OpenSSH\`
- **`rsync` is NOT installed** on the Windows side; it *is* on the VDS, so
  `tar -c … | ssh … tar -x` works.
- **`scp` is the right tool and it is fast.** Measured against the real payload:
  the 183,683,755-byte installer went up in **31.8 s** (~5.8 MB/s) with a
  matching md5. Plain `scp`, `scp -O` and `ssh host 'cat > file'` all work.
- **A caveat that cost an hour:** paramiko's SFTP *client* drops the channel a
  few KB into every transfer to this host — `sftp.put` and `sftp.open` both.
  OpenSSH's own `scp`/`sftp` are unaffected, so this is a paramiko problem, not
  a server one. It matters because the failure is silent in a specific way: the
  destination keeps its OLD contents, and a `caddy validate` immediately
  afterwards happily validates that old file and prints "Valid configuration".
  **Checksum both sides after any scripted upload.** That is how the stock
  Caddyfile was caught still sitting in `/etc/caddy/` after an "successful"
  deploy.
- Outbound port 22 works (verified).
- Every command runs in a **fresh process**: no persistent shell, no `nano`, no
  interactive prompt. Use `ssh host 'command'` one-shot, and either log in as root
  or set up `NOPASSWD` sudo.

### Connecting

```bash
ssh -i ~/.ssh/vellumcode_vds <user>@<ip>
```

Provider default user is usually `root`; some hand out `ubuntu`.

---

## 4. Order of operations — the dependencies are real

```
domain  →  DNS A records  →  VDS  →  Caddy gets TLS  →  feed goes live  →  release
```

- **Caddy cannot get a certificate before DNS points at the box.** ACME
  validates by connecting to the domain from outside.
- **Do not publish an installer that points at the feed before the feed answers.**
  The feed URL is baked into `app-update.yml` *inside every installer*. Ship one
  pointing at a dead address and those installs never update — and you cannot
  reach back and fix them.

---

## 5. DNS — Cloudflare

Once `vellumcode.com` is active in the Cloudflare dashboard, add:

| Type | Name | Content | Proxy |
|---|---|---|---|
| A | `@` | VDS IP | 🟠 **proxied** |
| A | `www` | VDS IP | 🟠 proxied |
| A | `updates` | VDS IP | ⚪ **DNS only — permanently** |

**`updates` stays grey.** It serves a 179 MB installer and the one file whose
freshness decides whether users see an update; edge-cache semantics there are a
liability, not an asset. Grey also keeps real client IPs in the logs, which is
half the reason for owning the feed at all.

Also set **SSL/TLS mode → Full (strict)**.

If the site's proxied hostname makes the ACME challenge awkward, start all three
records grey, get the certificate, then flip `@`/`www` to proxied.

---

## 6. Caddy, not nginx — and why

Caddy's automatic HTTPS is the deciding reason: it obtains the certificate on
first request and renews it forever, with no certbot, no renewal timer, no reload
hook, and no silent 2 a.m. failure ninety days from now. nginx's advantages —
built-in rate limiting, TCP/UDP proxying, higher throughput — are all irrelevant
for a marketing site and a file drop, and the performance gap never shows at
this traffic.

### `/etc/caddy/Caddyfile`

**The file lives in the repo at `site/deploy/Caddyfile`** and `npm run deploy:site`
uploads it. It is not reproduced here: a second copy in prose is a copy that
drifts, and the first thing that would have gone stale is the block this section
used to print — a static `file_server` for a hostname that is now a proxy.

Two things about it that are decisions rather than syntax:

- **Start with the staging CA** (`acme_ca https://acme-staging-v02.api.letsencrypt.org/directory`
  in a global block) when rebuilding this box from scratch, and remove it once
  issuance is proven. Let's Encrypt allows only **5 duplicate certificates per
  domain per week**, and setting this up involves reinstalling at least once.
- **`latest.yml` carries `no-store`, installers carry `immutable`.** The feed
  file decides whether an installed app sees an update, so it must never be
  cached by anyone; installers are version-named and their bytes never change.

### The site is a Node process now, not a directory of files

`landing/` was three static files and §10 said not to turn it into a framework.
That rule is retired; the reason it existed is still right and worth keeping. A
framework buys a build step, a long-running process, a supervisor and a
permanent maintenance surface. What changed is that the site now needs the
server: `/changelog` is rendered from this repository's own `CHANGELOG.md`, and
the contact and release API routes come next. The cost is being paid for
something.

Measured, the cost is smaller than the rule assumed. The deployed release is
**25 MB** — Next's standalone trace, not a `node_modules` — and the process idles
at **37 MB** resident.

- Source ships to `/srv/vellumcode-site/build` and is **built on the box**. The
  result lands in `releases/<timestamp>`; `current` is a symlink and the deploy
  is the swap. Three releases are kept, so a rollback is a link and not a
  rebuild.
- Built on the box on purpose: Next's standalone output traces a
  platform-specific SWC binary into the node_modules it emits, so a bundle
  assembled on Windows would hand the Linux server the wrong native module.
- `site/deploy/vellumcode-site.service` runs it as the `vellumsite` system user,
  bound to **`127.0.0.1:3000`**, under `ProtectSystem=strict` with the release
  directory as the only writable path — the home page revalidates hourly and
  writes its incremental cache there.
- **systemd, not pm2.** pm2 would put a second supervisor under the first, with
  its own restart policy and its own log file, and `systemctl status` would then
  report a healthy daemon while the site itself was dead. The one thing pm2
  would have bought — a restart that drops no requests — is bought instead by
  `lb_try_duration` on the proxy: measured, 60 requests spanning a
  `systemctl restart`, 60 × 200, no 502.
- `/var/www/site` still holds the old static page. It is unreferenced, it costs
  nothing, and it is what to point Caddy back at if the Node path ever has to be
  abandoned in a hurry.

### Deploying it

```bash
npm run deploy:site              # pack → upload → npm ci → build → swap → health → reload Caddy
npm run deploy:site -- --rollback
ssh -i ~/.ssh/vellumcode_vds root@45.133.36.43 'journalctl -u vellumcode-site -f'
```

`scripts/deploy-site.mjs` is the whole of it. Two things it does that matter:
the new release has to answer `200` on `127.0.0.1:3000` within 30 seconds or the
script puts the previous release back and exits non-zero, and the Caddyfile is
uploaded to `/tmp`, validated **there**, and only then installed — writing it
straight to `/etc/caddy` means a config that does not parse has already replaced
the one that does.

Cloudflare answers `cf-cache-status: DYNAMIC` for the HTML, so the `s-maxage`
Next sets on the revalidating home page is inert at the edge and a deploy is
visible immediately. If HTML caching is ever turned on at Cloudflare, a deploy
needs a purge to follow it.

### Harden the box

`ufw allow 22,80,443` · `fail2ban` · disable password auth and root password
login in `sshd_config` · `unattended-upgrades` for security patches.

Back up `/var/lib/caddy/` — it holds the issued certificates, so restoring it
skips both the ACME challenge and the rate limit.

---

## 7. Already done in the code

`src/shared/brand.ts` now holds the brand facts, imported on both sides:

```ts
export const SITE_URL = 'https://vellumcode.com';
export const APP_TITLE = 'Vellum Code';
```

Three call sites were pointing at **two different, wrong domains** — the plugin
marketplace and the Upgrade button at `vellum.dev`, and OpenRouter's attribution
headers at `vellumtweaks.com` (a pre-rename name). A fourth, the bundled
`resources/marketplace-stub.json`, shipped a tarball URL on `vellum.dev`.

`src/shared/brand.test.ts` fails if either retired domain appears anywhere under
`src/` or `resources/`. **It already caught two the manual grep missed.** If a
rename is ever needed again: change `brand.ts`, run `npm test`, fix what it names.

---

## 8. Code still to change for the feed

### 8.1 `electron-builder.yml` — the publish block ✅ done

The only thing that decides what `app-update.yml` says inside the binary, which
is the address each installed copy checks forever:

```yaml
publish:
  - provider: generic
    url: https://updates.vellumcode.com/
    channel: latest
```

### 8.2 `scripts/publish-release.mjs` ✅ rewritten

It used to create a tag and a GitHub release on `kxrk0/vellum-code-releases` and
upload with `curl`, because electron-builder's own publisher 422s creating a
published release in a different repo under a new tag. A generic provider makes
all of that unnecessary. Three things survived the rewrite:

- **`changelogSection(version)`.** A generic feed has no release body, so the
  notes travel inside `latest.yml` as `releaseNotes` or the update modal renders
  blank. Verified in the rehearsal: 1,455 characters landed in the uploaded yml.
- **Upload order — the correctness argument.** `latest.yml` goes **last**. The
  moment it names a new version every running app starts fetching what it points
  at, within five minutes, because that is the poll interval. Installer, then
  blockmap, then the feed.
- **The local `git tag`.** `generate-changelog.mjs` scopes its range with
  `git describe --tags`; without it every later release re-scans from the
  previous tag and duplicates the changelog.

Added: every upload is checksummed against the local file before the next one
starts, for the reason in §3 — a failed transfer to this box can leave the old
bytes in place and report nothing.

Configuration is environment, not code: `VELLUM_FEED_HOST` / `_USER` / `_PATH` /
`_OWNER` / `_KEY`, defaulting to `root@updates.vellumcode.com:/var/www/updates`
owned by `caddy:caddy`. To rehearse without touching the live feed, point
`VELLUM_FEED_PATH` at a scratch directory — that is how this was tested.

### 8.3 `build:win:publish` ✅ deleted

`electron-builder --publish always` was the broken path for a cross-repo GitHub
release. It does not start working with a generic provider — it gets worse.
**electron-builder's generic provider is download-only; it has no publisher.**
The command would have uploaded nothing and exited 0. A script that silently
does nothing is more dangerous than one that fails, so it is gone from
`package.json`. `npm run release` is the only publish path.

### 8.4 `dev-app-update.yml`

Already corrected to point at the real feed. It is **not read today**:
`AutoUpdaterService.checkNow()` returns early when `!app.isPackaged`, and
electron-updater 6 only consults this file when `forceDevUpdateConfig` is set
(verified in `node_modules/electron-updater/out/AppUpdater.js`: `isEnabled =
isPackaged || forceDevUpdateConfig`, default `false`). It exists so that turning
that flag on works instead of silently checking a repo that does not exist.

### 8.5 Verifying the updater

`checkNow()` refuses to run unpackaged, so testing requires an **installed build**
(`release/VellumCodeSetup-*.exe`), not `npm run dev`. Note that a dev run keeps
its data in `%APPDATA%\vellum-code-dev` and the installed app in
`%APPDATA%\vellum-code` — different worlds.

End-to-end check: bump the version, build, publish to the VDS, install the
*previous* version on a machine, and confirm the update icon appears.

---

## 9. CI — the Actions limit

**Verified numbers** (GitHub, 2026-09): Free plan includes **2,000 minutes/month**
for private repos. Multipliers: **Linux 1×, Windows 2×, macOS 10×**.
**Self-hosted runners consume no minutes.**

**Estimated** shape of this repo's usage — the job list below is read from
`ci.yml`, but no run time was ever measured. Check the repo's
Settings → Billing → Actions usage for the real figures before deciding anything:

```
4 ubuntu jobs (typecheck, lint, unit, e2e)   ≈  28 min   (assumed ~7 min each)
build matrix: ubuntu                         ≈  10 min
build matrix: windows  ×2                    ≈  24 min
build matrix: macos    ×10                   ≈ 120 min   ← 63% of everything
                                        total ≈ 182 min per CI run
```

≈11 runs/month before the free allowance is gone — **if** those durations hold.
The ratio is the part that matters and it is robust: whatever the real numbers,
the macOS job costs ten times its duration.

`ci.yml` fires on **every push to main and every PR**, and each of its five jobs
runs its own `npm ci` — seven installs per run once the three-OS build matrix
expands (537 packages / 532 MB each; `cache: 'npm'` caches the tarball cache, not
`node_modules`).

### The plan, in impact order — steps 1–3 are ✅ applied to `ci.yml`

1. **Remove macOS from the matrix.** Alone it is ~63% of the bill, and the thing
   it produces is unusable anyway: `electron-builder.yml` has `notarize: false`
   and `release.yml` has the Apple secrets commented out, so the `.dmg` is
   unsigned and Gatekeeper blocks it. Nothing is lost.
2. **Do not run the build matrix on pull requests** — only on `main` and tags.
3. **Move the ubuntu jobs to the self-hosted runner** (`runs-on: [self-hosted, linux]`)
   — but **register two runner instances, not one**. See below.
4. Windows stays on GitHub. Only a Windows machine can self-host it. At ~24
   min/run the free tier covers ~80 runs/month, which is probably enough; the
   alternatives are a Windows VDS (~$20–40/mo) or the owner's own PC.

Steps 1 and 2 alone bring it under the limit **without any infrastructure**.
Step 3 makes the Linux half free.

### Self-hosted is cheaper, not faster — and one runner is slower

Do not expect the jobs to speed up. GitHub's `ubuntu-latest` for a private repo
is 2 vCPU / 7 GB on modern silicon; this box is a 2016 Xeon, shared. The `e2e`
job is the one that hurts: `playwright.config.ts` pins **`workers: 1`** (the app
takes a single-instance lock), so it cannot use the extra cores and rides on
single-thread speed, which is exactly where the old Xeon loses.

What self-hosted actually buys, besides the minutes, is that **the box remembers**:

- `npm ci` runs in all four jobs — 537 packages, and `postinstall` runs
  `scripts/rebuild-native.mjs`, which *compiles* `better-sqlite3` and `node-pty`
  against Electron's ABI. That native build is the most expensive part of the
  install and a persistent runner can cache it.
- `cache: 'npm'` on the hosted runners caches the tarball cache, not `node_modules`.
- The Electron binary download (~100–250 MB) repeats on every hosted `e2e` job.
- Checkout becomes an incremental fetch instead of a fresh clone.

Playwright browsers are *not* a factor — the suite drives Electron via
`_electron`, so no chromium is downloaded.

**The parallelism trap.** In `ci.yml`, `typecheck` and `lint` are independent and
`unit` and `e2e` both `needs: [typecheck]`. GitHub runs those pairs concurrently;
a single self-hosted runner serialises all four:

| Setup | Wall clock | Billed minutes |
|---|---|---|
| GitHub hosted | `typecheck` + max(`unit`, `e2e`) ≈ 17 min | ~28 |
| Self-hosted, **1 runner** | all four in sequence ≈ **30+ min** | 0 |
| Self-hosted, **2 runners** | same shape as GitHub, minus cache work ≈ 13–15 min | 0 |

So run two runner instances on the box. The worst concurrent pair is `unit` +
`e2e`: vitest workers ~1–1,5 GB alongside the rollup build's ~2–2,5 GB peak and
then Electron + xvfb ~1 GB — about 5,5 GB with the OS. **That fits in 7 GB and
would not have fit in 5** (§2).

### Runner isolation — important

A self-hosted runner executes **whatever the workflow says**. The feed directory
is what every user's updater trusts. Put them on one box carelessly and a
compromised job can rewrite `latest.yml` and push a malicious installer to every
user.

Therefore, on this VDS:

- Run both runner instances as one dedicated user (`gh-runner`), **no sudo**, and **no write
  access to `/var/www/updates`**
- Deploy as a different user/key that *can* write there
- If the repo ever accepts PRs from forks, **disable the runner** — that is the
  scenario where untrusted code reaches it

Full isolation would mean two boxes. At this scale the split above is enough.

---

## 10. Do not

Each of these looks like an improvement and is not.

- **Do not put macOS back in the CI matrix** until notarization is actually
  configured. It is 10× the minutes for an installer nobody can open.
- **Do not fold `kxrk0/vellum-code-releases` back into the source repo.** Private
  repos cannot serve release assets anonymously, and `electron-updater` fetches
  the feed with **no token** — a token cannot ship inside the binary. The public
  release repo was structural, not a workaround for a limit.
- **Do not delete that repo either.** It becomes the **archive**: the VDS is the
  live feed, GitHub keeps the history. The VDS has no snapshots, and the
  installers there are the only rebuild path. Update its README — it currently
  calls itself the official release channel, which stops being true.
- **Do not orange-cloud `updates.`** See §5.
- ~~**Do not convert `landing/` to Next.js.**~~ **Retired 2026-09-11**, and the
  reasoning is kept rather than deleted because it was sound: a framework buys a
  build step, a long-running process, a supervisor and a permanent maintenance
  surface, and a static page needs none of them. It stopped applying when the
  site started needing the server — `/changelog` is rendered from `CHANGELOG.md`
  and the API routes follow. The numbers the rule guessed at were also high:
  25 MB deployed, 37 MB resident. See §6.
- **Do not run pm2 next to the systemd unit.** Two supervisors for one process
  means two restart policies and two log destinations, and `systemctl status`
  reporting a healthy pm2 daemon while the site is down. See §6.
- **Do not publish an installer before the feed is live.** See §4.
- **Do not buy the Ultra VDS package.** See §2.
- **Do not register a single self-hosted runner expecting CI to get faster.** It
  gets *free*, not fast — and one runner serialises four jobs GitHub was running
  two at a time, so the run gets longer. Two instances. See §9.
- **Do not install Ubuntu 25.04 because it is the newest offered.** It is a
  9-month interim release; picking it schedules a distribution upgrade on a
  server that exists to sit still. 24.04 LTS is supported to 2029. See §12.
- **Do not move only the installers to R2 and leave `latest.yml` on the VDS.**
  The generic provider builds the installer URL relative to the feed URL, so the
  split is not the one-line change it looks like. Move both or neither. See §2.

---

## 11. Proof it worked

```bash
# site and TLS
curl -sI https://vellumcode.com | head -1                 # HTTP/2 200
curl -sI https://updates.vellumcode.com/latest.yml | head -3
#   → 200, and Cache-Control: no-store

# range requests — electron-updater's differential download needs these.
# A 206 here is what makes the .blockmap worth shipping.
curl -sI -r 0-100 https://updates.vellumcode.com/VellumCodeSetup-x64-<ver>.exe | head -1

# the feed parses and names the right version
curl -s https://updates.vellumcode.com/latest.yml | head -3

# the site is the Node process, not the old static files
curl -sI https://vellumcode.com | grep -i x-nextjs-prerender   # → 1
curl -s  https://vellumcode.com/changelog | grep -c "Every release"

# a deploy drops no requests — run during `systemctl restart vellumcode-site`
for i in $(seq 1 60); do curl -so /dev/null -w "%{http_code}
" https://vellumcode.com; sleep .25; done | sort | uniq -c
# → 60 200. `lb_try_duration` on the proxy is what makes that true.

# the service survives a reboot
systemctl is-enabled vellumcode-site   # → enabled

# runner is online
# GitHub → repo → Settings → Actions → Runners → should read "Idle"
```

Then the real one: install the **previous** version on a Windows machine and
watch for the update icon. That is the only test that proves the whole chain.

---

## 12. Immediate next step

**v0.2.0 is published.** One step of the chain is still untested, and it is the
only one a machine cannot do:

1. **Install v0.1.62 on a Windows machine and wait for the update icon.** The
   feed serves the right bytes with the right headers and the packaged app's
   `app-update.yml` points at it — all verified. What has never run is
   electron-updater actually noticing, downloading and applying. Note that
   v0.1.62's own `app-update.yml` still points at GitHub, so **the honest test
   is the NEXT release**: install 0.2.0, publish 0.2.1, watch 0.2.0 update
   itself. That is the first version whose updater looks at our feed.

### How to publish, now that it has been done once

```bash
npm version <next> --no-git-tag-version
node scripts/generate-changelog.mjs      # then EDIT the section it writes
#                                        # the notes live in CHANGELOG.md and on
#                                        # the site; nothing mirrors them into
#                                        # the dictionaries any more
git commit -am "chore(release): vX.Y.Z"
npm run build && npx electron-builder --win --publish=never
VELLUM_FEED_KEY=~/.ssh/vellumcode_vds node scripts/publish-release.mjs
git push origin main --follow-tags
```

Do **not** just run `npm run release`: it calls `generate-changelog.mjs`, which
is not idempotent, so the section gets written a second time and the reviewed
notes are replaced by a raw list of commit subjects. Generate, curate, commit,
then build.

### The tag trigger, and why it was defused

Pushing `v0.2.0` fired `release.yml`, which had to be cancelled mid-run. It
would have run on three operating systems with every leg calling
`publish-release.mjs` — three matrix legs racing on the one file whose write
order is the whole correctness argument — while also regenerating the changelog
over the curated one. macOS was still in that matrix after being taken out of
`ci.yml`.

It now builds Windows only and keeps the installer as a 90-day artifact,
publishing nowhere. Automating the publish means putting the box's private key
in repository secrets, and a workflow runs whatever a branch says. That is a
decision to make deliberately, not a default to drift into.

Everything below has been done and verified:

- `electron-builder.yml` → `provider: generic` at `https://updates.vellumcode.com/`
- `scripts/publish-release.mjs` rewritten: scp, checksum each file, notes into
  `latest.yml`, installer → blockmap → feed last. Rehearsed against
  `/tmp/feedtest` with the real 175 MB installer; every checksum matched and
  `releaseNotes` landed in the uploaded yml.
- `build:win:publish` deleted — electron-builder's generic provider is
  download-only, so `--publish always` would have uploaded nothing *and said
  nothing*, which is worse than failing.
- `ci.yml`: macOS gone, build matrix `if: github.event_name == 'push'`, the four
  check jobs on `[self-hosted, linux]`.

**The first `npm run release` needs `VELLUM_FEED_KEY`** (or an agent holding the
deploy key) in the environment. Without it scp falls back to whatever the default
identity is and the publish fails at the first upload — loudly, which is fine.

### One consequence of self-hosting CI, stated plainly

With `runs-on: [self-hosted, linux]`, a job whose runner is offline **queues
forever** rather than falling back to GitHub's. If the box is rebooting or the
services are down, CI does not fail — it hangs, which looks like a slow run.
`systemctl status 'actions.runner.*'` on the box is the check;
`gh api repos/kxrk0/vellum-tweaks/actions/runners` is the check from anywhere.
Both services are `enabled`, so a reboot brings them back on its own.

### Two things noticed while deploying, neither fixed

- `landing/index.html` links to `github.com/kxrk0/vellum-tweaks` for the README,
  CHANGELOG, CLI docs, LICENSE and issues. That repo is **private**, so every one
  of those is a 404 for a visitor. Either make the linked docs public or point
  them somewhere that exists.
- The download button still points at `vellum-code-releases/releases` rather than
  the feed. That may be deliberate (§10 keeps that repo as the archive) — but it
  is a decision, not an oversight to leave unexamined.

### Historical: the original next-step list

The VDS has been bought. This is what that step was:

1. Buy `VDS L-TR 7GB` — **281,88 TL/ay with KDV** (§2). At checkout:
   - **OS: Ubuntu 24.04 LTS (Noble Numbat).** The only LTS on the provider's
     list. 23.10 Mantic is EOL since July 2024 and takes no security patches;
     25.04 Plucky is a 9-month interim release that would need a full
     distribution upgrade within months. 24.04 is also what `ubuntu-latest`
     resolves to on GitHub's hosted runners today, so the self-hosted runner
     behaves the same as CI instead of differently.
   - Paste the public key from §3 into the SSH-key field
   - No control panel
   - Ask support: **does "Sınırsız Trafik" have a fair-use cap, and at what
     number?** (§2 — it is the one spec that eventually binds)
2. Report back **IP + username**
3. Then: harden → Caddy → site → feed → runner → CI edits → first release
