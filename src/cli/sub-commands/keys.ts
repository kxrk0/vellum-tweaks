/**
 * keys — `vellum keys <set|unset|list>` for managing the
 * `~/.vellum/cli/secrets.json` from outside the REPL. Stays in
 * lock-step with the bridge/secret-store + KeyDialog surface.
 */

import {
  saveSecret,
  deleteSecret,
  listKeyStatus,
  maskKey,
  readSecret,
  readNamedSecret,
  listNamedSecrets,
} from '../bridge/secret-store';
import { planKeyName, isProviderName } from '../bridge/key-names';

export interface KeysOptions {
  action: string;
  args: string[];
}

export async function runKeys(opts: KeysOptions): Promise<void> {
  switch (opts.action) {
    case 'list': {
      const status = listKeyStatus();
      for (const s of status) {
        const mark =
          s.source === 'env' ? '✓ env' :
            s.source === 'file' ? '✓ file' : '·';
        process.stdout.write(`  ${s.provider.padEnd(12)} ${mark}${s.envVar ? `  (${s.envVar})` : ''}\n`);
      }
      // Anything stored that is not a provider. Without this the table walked
      // the provider map alone, so a key saved under a typo was invisible —
      // the user saw the real provider still unset and nothing to explain it.
      const named = listNamedSecrets();
      if (named.length > 0) {
        process.stdout.write(`\n  named secrets: ${named.join(', ')}\n`);
      }
      process.exit(0);
      break;
    }
    case 'set': {
      const [provider, ...rest] = opts.args;
      const value = rest.join(' ').trim();
      if (!provider || !value) {
        process.stderr.write('Usage: vellum keys set <provider> <value>\n');
        process.exit(1);
      }
      // A credential under a name nothing reads is the failure here:
      // `anthropc` is one letter off a provider, and `keys list` shows the
      // real one still unset. An UNRELATED name passes — MCP configs
      // reference a `secret:` placeholder and `web_search` reads `tavily`.
      const named = planKeyName(provider);
      if (named.kind === 'error') {
        process.stderr.write(`${named.message}\n`);
        process.exit(1);
      }
      saveSecret(named.name, value);
      process.stdout.write(`saved key for ${named.name} (${maskKey(value)})\n`);
      process.exit(0);
      break;
    }
    case 'unset': {
      const provider = opts.args[0];
      if (!provider) {
        process.stderr.write('Usage: vellum keys unset <provider>\n');
        process.exit(1);
      }
      // Reported from what the store did, not from having asked it to.
      const removed = deleteSecret(provider);
      if (!removed) {
        process.stderr.write(`no key stored for ${provider}\n`);
        process.exit(1);
      }
      process.stdout.write(`removed key for ${provider}\n`);
      process.exit(0);
      break;
    }
    case 'show': {
      const provider = opts.args[0];
      if (!provider) {
        process.stderr.write('Usage: vellum keys show <provider>\n');
        process.exit(1);
      }
      // `readSecret` knows each PROVIDER's env var — google's is
      // `GEMINI_API_KEY`, not `GOOGLE_API_KEY` — so the two readers are not
      // interchangeable. Handed a named secret it found no env var, returned
      // '' and reported `no key set` over a key that was sitting in the file.
      const value = isProviderName(provider)
        ? readSecret(provider)
        : readNamedSecret(provider);
      if (!value) {
        process.stderr.write(`no key set for ${provider}\n`);
        process.exit(1);
      }
      process.stdout.write(`${provider}  ${maskKey(value)}\n`);
      process.exit(0);
      break;
    }
    default:
      process.stderr.write('Usage: vellum keys <list|set|unset|show>\n');
      process.exit(1);
  }
}
