/**
 * The one place a runner URL is judged.
 *
 * The handler used to accept anything matching `/^https?:\/\//i` and store
 * the string verbatim, which breaks the module's own promise two ways.
 *
 * **Credentials.** `https://alice:s3cr3t@host/` passes a scheme check, and
 * `saveAppSettings` writes it to `app-settings.json` in plaintext — while
 * `remote.ts`'s header says "the token is stored in the DPAPI-backed
 * SecretStore, never in app-settings JSON". A URL carrying userinfo, or a
 * `?token=` query, is a credential in exactly the file that promises not to
 * hold one. Tunnels and hosted proxies hand people URLs in that shape, so
 * pasting one is ordinary rather than perverse.
 *
 * **A path that cannot work.** Every call builds `${url}/v1/chat/send` by
 * concatenation, so a query or a fragment silently corrupts the endpoint:
 * `https://h/api?t=1` becomes `https://h/api?t=1/v1/chat/send`, and
 * `https://h#f` puts the whole route in the fragment. The user's only
 * symptom is "Could not reach …", which sends them to check a tunnel that
 * was never the problem.
 *
 * Refused rather than stripped: silently dropping the credential someone
 * pasted would leave them believing it was sent.
 */
export function normalizeRunnerUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('Runner URL is required.');

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error(`"${trimmed}" is not a URL — use http://host:port or https://host.`);
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Runner URL must be http(s).');
  }
  if (!url.hostname) throw new Error('Runner URL needs a host.');
  if (url.username || url.password) {
    throw new Error(
      'Runner URL must not carry a username or password — app-settings.json is plaintext. ' +
        'Put the credential in the runner token, which is stored encrypted.',
    );
  }
  if (url.search) {
    throw new Error(
      'Runner URL must not carry a query string — it is joined with `/v1/chat/send`, ' +
        'so a query would corrupt every request. Put a credential in the runner token.',
    );
  }
  if (url.hash) {
    throw new Error('Runner URL must not carry a fragment — it is joined with the API path.');
  }

  // Origin plus path, no trailing slash: what every call concatenates onto.
  return (url.origin + url.pathname).replace(/\/+$/, '');
}
