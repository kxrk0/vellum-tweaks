#!/usr/bin/env node
/**
 * Post a push report to a Discord webhook.
 *
 * Runs from .github/workflows/discord-notify.yml on every push to main. The
 * webhook URL is a repository secret and is never read from a file — a webhook
 * committed to the repo is a webhook anyone who clones it can post to.
 *
 * Shape of the report: the version and what changed at the top, then the
 * commit/author/date row, then the diff totals, then the files with their
 * per-file line counts. It is written for someone reading Discord on a phone
 * who wants to know what landed without opening GitHub.
 *
 * Exits 0 on every failure path. A broken notification must never fail a push.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

/* Record/field separators for `git log --format`: a commit message can contain
   any printable character, so the delimiters have to be ones it cannot. */
const FS = '\x1f';
const RS = '\x1e';

/* ── Limits. Discord rejects the whole payload if any of these is exceeded,
      so every one of them is enforced before the request, not discovered. ── */
const MAX_DESCRIPTION = 4000;      // hard API limit 4096
const MAX_FIELD_VALUE = 1000;      // hard API limit 1024
const MAX_COMMITS_SHOWN = 8;
const MAX_FILES_SHOWN = 10;

const git = (...args) =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }).trim();

/** A tree of zeroes is git's way of saying "this ref did not exist before". */
const isNullSha = (sha) => !sha || /^0+$/.test(sha);

/** Discord's `ansi` block: green additions, red deletions, like a diff stat. */
const green = (s) => `\x1b[0;32m${s}\x1b[0m`;
const red = (s) => `\x1b[0;31m${s}\x1b[0m`;

/** Cut to a budget on a line boundary, so a report never ends mid-path. */
function fit(text, max) {
  if (text.length <= max) return text;
  const head = text.slice(0, max - 2);
  const cut = head.lastIndexOf('\n');
  return `${cut > max * 0.5 ? head.slice(0, cut) : head}…`;
}

/**
 * The first prose sentence of a commit body — what the subject does not say.
 *
 * Skips the trailers (Co-Authored-By and friends) and anything that reads as
 * structure rather than prose: list markers, headings, code fences. A commit
 * body that opens with a numbered plan should contribute its lead paragraph,
 * not "1.".
 */
function bodyLead(body) {
  for (const rawPara of body.split(/\n\s*\n/)) {
    const para = rawPara.trim();
    if (!para) continue;
    if (/^(Co-Authored-By|Signed-off-by|Refs?|Closes|Fixes):/i.test(para)) continue;
    if (/^[-*+\d#`|>]/.test(para)) continue;
    const oneLine = para.replace(/\s+/g, ' ');
    const stop = oneLine.search(/\.\s|\.$/);
    return stop === -1 ? oneLine : oneLine.slice(0, stop + 1);
  }
  return '';
}

/** `type(scope): rest` → bold scope-less subject, so the list reads as prose. */
function formatSubject(subject) {
  const m = subject.match(/^(\w+)(\([^)]*\))?:\s*(.+)$/);
  return m ? m[3] : subject;
}

function main() {
  // DISCORD_DRY_RUN prints the payload instead of posting it, so the report
  // can be checked against a real range without a webhook in hand.
  const dryRun = process.env.DISCORD_DRY_RUN === '1';
  const webhook = process.env.DISCORD_WEBHOOK_URL;
  if (!webhook && !dryRun) {
    console.log('[discord] no DISCORD_WEBHOOK_URL — nothing to do');
    return;
  }

  const after = process.env.AFTER_SHA || git('rev-parse', 'HEAD');
  const before = process.env.BEFORE_SHA;
  // A first push to a branch has no "before". One commit is a truthful report;
  // the repo's whole history is not.
  const range = isNullSha(before) ? `${after}~1..${after}` : `${before}..${after}`;

  let logRaw;
  try {
    logRaw = git('log', '--no-merges', '--format=%H%x1f%h%x1f%an%x1f%aI%x1f%s%x1f%b%x1e', range);
  } catch {
    console.log('[discord] could not read the range — skipping');
    return;
  }

  const commits = logRaw
    .split(RS)
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => {
      const [sha, short, author, date, subject, body = ''] = r.split(FS);
      return { sha, short, author, date, subject, body };
    });

  if (commits.length === 0) {
    console.log('[discord] no non-merge commits in range — skipping');
    return;
  }

  const head = commits[0];
  const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
  const repo = process.env.GITHUB_REPOSITORY || 'vellum-tweaks';
  const branch = (process.env.GITHUB_REF_NAME || 'main').trim();
  const repoUrl = `https://github.com/${repo}`;

  /* ── What changed, as prose ────────────────────────────────────────────── */
  const shown = commits.slice(0, MAX_COMMITS_SHOWN);
  const bullets = shown.map((c) => {
    const lead = bodyLead(c.body);
    const title = `**${formatSubject(c.subject)}**`;
    return lead ? `• ${title} — ${lead}` : `• ${title}`;
  });
  const rest = commits.length - shown.length;
  if (rest > 0) bullets.push(`• *ve ${rest} commit daha*`);

  const description = fit(`**Geliştirmeler**\n\n${bullets.join('\n\n')}`, MAX_DESCRIPTION);

  /* ── Diff totals and the files behind them ─────────────────────────────── */
  let numstat = '';
  try {
    numstat = git('diff', '--numstat', range);
  } catch {
    /* a rewritten range still deserves the commit list */
  }

  const files = numstat
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [add, del, ...pathParts] = line.split('\t');
      // Binary files report '-' for both counts.
      return {
        add: add === '-' ? 0 : Number(add),
        del: del === '-' ? 0 : Number(del),
        binary: add === '-',
        path: pathParts.join('\t'),
      };
    })
    .sort((a, b) => b.add + b.del - (a.add + a.del));

  const totalAdd = files.reduce((n, f) => n + f.add, 0);
  const totalDel = files.reduce((n, f) => n + f.del, 0);

  const fields = [
    { name: 'Commit', value: `[\`${head.short}\`](${repoUrl}/commit/${head.sha})`, inline: true },
    { name: 'Kişi', value: head.author, inline: true },
    {
      name: 'Tarih',
      value: new Date(head.date).toLocaleString('tr-TR', {
        day: '2-digit', month: 'short', year: 'numeric',
        hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul',
      }),
      inline: true,
    },
  ];

  if (files.length > 0) {
    const plural = files.length === 1 ? 'dosya' : 'dosya';
    fields.push({
      name: 'Değişiklik',
      value:
        `${files.length} ${plural} değişti, ` +
        `${totalAdd.toLocaleString('tr-TR')} ekleme(+), ` +
        `${totalDel.toLocaleString('tr-TR')} silme(-)`,
    });

    const listed = files.slice(0, MAX_FILES_SHOWN);
    const width = Math.max(...listed.map((f) => String(f.add).length + 1));
    const rows = listed.map((f) => {
      if (f.binary) return `${'  ikili'.padStart(width + 5)}  ${f.path}`;
      const a = green(`+${f.add}`.padStart(width));
      const d = red(`-${f.del}`.padEnd(4));
      return `${a}  ${d}  ${f.path}`;
    });
    const hidden = files.length - listed.length;
    if (hidden > 0) rows.push('', `+ ${hidden} dosya daha`);

    fields.push({
      name: 'Dosyalar',
      value: fit('```ansi\n' + rows.join('\n'), MAX_FIELD_VALUE - 4) + '\n```',
    });
  }

  const payload = {
    username: 'Vellum Logs',
    embeds: [
      {
        title: `Vellum Code ${version}`,
        url: `${repoUrl}/commit/${head.sha}`,
        // The accent is the strongest ink of the dark theme — the app's own.
        color: 0xece7dc,
        description,
        fields,
        footer: {
          text: `${repo} · ${branch} · ${commits.length} commit`,
        },
        timestamp: head.date,
      },
    ],
  };

  if (dryRun) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }
  post(webhook, payload);
}

async function post(webhook, payload) {
  try {
    const res = await fetch(`${webhook}?wait=true`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      // Print the reason but never the URL — it is the credential.
      console.log(`[discord] webhook rejected the report: ${res.status} ${await res.text()}`);
      return;
    }
    console.log('[discord] report posted');
  } catch (err) {
    console.log(`[discord] could not reach the webhook: ${err?.message ?? err}`);
  }
}

main();
