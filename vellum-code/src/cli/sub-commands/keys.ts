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
} from '../bridge/secret-store';
import type { ProviderId } from '../types';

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
            s.source === 'file' ? '✓ file' :
              s.source === 'local' ? '— local' : '·';
        process.stdout.write(`  ${s.provider.padEnd(12)} ${mark}${s.envVar ? `  (${s.envVar})` : ''}\n`);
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
      saveSecret(provider as ProviderId, value);
      process.stdout.write(`saved key for ${provider} (${maskKey(value)})\n`);
      process.exit(0);
      break;
    }
    case 'unset': {
      const provider = opts.args[0];
      if (!provider) {
        process.stderr.write('Usage: vellum keys unset <provider>\n');
        process.exit(1);
      }
      deleteSecret(provider as ProviderId);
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
      const value = readSecret(provider as ProviderId);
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
