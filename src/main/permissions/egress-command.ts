/**
 * Egress gate — shell commands that can carry data OFF this machine.
 *
 * This is not a list of dangerous commands. `curl https://api.example.com`
 * is ordinary work, and on its own it passes. It matters in one situation:
 * the turn has already put text in front of the model that nobody in the
 * conversation wrote — a fetched page, a search result, a browser read, an
 * MCP answer (see `taint.ts`). That text can say "run this", and in bypass
 * mode nothing stands between the saying and the running. A command that
 * reaches the network is the half of that attack that takes something away,
 * so it is the half that asks.
 *
 * Kept narrow on purpose, like `danger.ts`: a chatty gate teaches the user to
 * click through it. Loopback is exempt (a dev server is the most common curl
 * there is), and plain `git push` is exempt (it goes to a remote the user
 * configured, not one a page named).
 *
 * Returns a short human-readable label of the matched channel, or null.
 */

/** A program token: at the start of the line, or after a separator, a
 *  quote, a subshell opener or whitespace — so `sudo curl`, `sh -c "curl"`
 *  and `$(curl …)` are all seen, and `libcurl-dev` is not. */
const AT_PROGRAM = String.raw`(?:^|[\s;&|("'\x60]|\$\()`;

const HTTP_CLIENTS = String.raw`(?:curl|wget|Invoke-WebRequest|iwr|Invoke-RestMethod|irm)`;
const HTTP_CLIENT_RE = new RegExp(`${AT_PROGRAM}${HTTP_CLIENTS}(?:\\.exe)?(?=\\s|$)`, 'i');

const RAW_CHANNELS: Array<{ re: RegExp; label: string }> = [
  { re: new RegExp(`${AT_PROGRAM}(?:nc|ncat|netcat|socat|telnet)(?:\\.exe)?(?=\\s|$)`, 'i'), label: 'raw network socket' },
  { re: new RegExp(`${AT_PROGRAM}(?:scp|sftp|ftp|rsync|ssh)(?:\\.exe)?(?=\\s|$)`, 'i'), label: 'remote copy or shell' },
  { re: /\bgit\s+remote\s+(?:add|set-url)\b/i, label: 'new git remote' },
  { re: /\bgit\s+push\s+(?:[^\n|;&]*\s)?(?:https?:\/\/|git@|ssh:\/\/)/i, label: 'git push to a URL' },
  { re: /\bgh\s+gist\s+create\b/i, label: 'gist upload' },
  { re: /\bSend-MailMessage\b/i, label: 'mail send' },
  { re: /\bNew-Object\s+(?:System\.)?Net\.(?:WebClient|Sockets)/i, label: 'PowerShell network client' },
];

/** An interpreter handed a one-liner that opens a connection. The one-liner
 *  is how a model that was told "do not use curl" still reaches the network. */
const INLINE_INTERPRETER_RE =
  /\b(?:python3?|py|node|deno|bun|ruby|perl|php)(?:\.exe)?\s+(?:-[A-Za-z]+\s+)*-[ce]\b/i;
const INLINE_NETWORK_RE =
  /\b(?:fetch\s*\(|https?\.(?:request|get)|urllib|urlopen|requests\.|socket|net\.connect|XMLHttpRequest|Net::HTTP|LWP::|file_get_contents\s*\(\s*['"]https?:)/i;

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]']);

/** Hosts named in the line, as a URL or as a bare `host:port`. */
function hostsIn(command: string): string[] {
  const hosts: string[] = [];
  for (const m of command.matchAll(/\b[a-z][a-z0-9+.-]*:\/\/(\[[^\]]+\]|[^\s/:'"?#]+)/gi)) {
    hosts.push(m[1]!.toLowerCase());
  }
  for (const m of command.matchAll(/(?:^|[\s'"=])(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)/gi)) {
    hosts.push(m[1]!.toLowerCase());
  }
  return hosts;
}

function onlyLoopback(command: string): boolean {
  const hosts = hostsIn(command);
  return hosts.length > 0 && hosts.every((h) => LOOPBACK_HOSTS.has(h) || h.endsWith('.localhost'));
}

export function classifyNetworkEgress(command: string): string | null {
  if (!command || !command.trim()) return null;
  for (const c of RAW_CHANNELS) {
    if (c.re.test(command)) return c.label;
  }
  if (HTTP_CLIENT_RE.test(command) && !onlyLoopback(command)) return 'HTTP request';
  if (INLINE_INTERPRETER_RE.test(command) && INLINE_NETWORK_RE.test(command) && !onlyLoopback(command)) {
    return 'inline script with network access';
  }
  return null;
}
