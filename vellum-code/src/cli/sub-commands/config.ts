/**
 * config — `vellum config` reads the merged CLI configuration
 * (env-resolved keys + prefs + workspace history) and prints it.
 * No-args lists; `vellum config get <key>` prints a single field;
 * `vellum config edit` opens the prefs.json in $EDITOR.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { listKeyStatus, maskKey } from '../bridge/secret-store';
import { readPrefs, writePrefs } from '../bridge/prefs-store';

export interface ConfigOptions {
  action: string;
  args: string[];
}

function home(): string {
  return path.join(os.homedir(), '.vellum', 'cli');
}

function summarize(): Record<string, unknown> {
  const prefs = readPrefs();
  const keys = listKeyStatus().map((k) => ({
    provider: k.provider,
    source: k.source,
    envVar: k.envVar || null,
  }));
  return {
    home: home(),
    prefs,
    keys,
    workspaces: (() => {
      try {
        const raw = fs.readFileSync(path.join(home(), 'last-session.json'), 'utf8');
        return JSON.parse(raw) as Record<string, string>;
      } catch {
        return {};
      }
    })(),
  };
}

export async function runConfig(opts: ConfigOptions): Promise<void> {
  switch (opts.action ?? 'list') {
    case 'list':
    case undefined: {
      const merged = summarize();
      process.stdout.write(JSON.stringify(merged, null, 2) + '\n');
      process.exit(0);
      break;
    }
    case 'get': {
      const key = opts.args[0];
      if (!key) {
        process.stderr.write('Usage: vellum config get <key>\n');
        process.exit(1);
      }
      const merged = summarize() as Record<string, unknown>;
      const val = (merged.prefs as Record<string, unknown>)?.[key];
      if (val === undefined) {
        process.stderr.write(`no pref '${key}'\n`);
        process.exit(1);
      }
      process.stdout.write(`${val}\n`);
      process.exit(0);
      break;
    }
    case 'set': {
      const [key, ...rest] = opts.args;
      const value = rest.join(' ');
      if (!key || !value) {
        process.stderr.write('Usage: vellum config set <key> <value>\n');
        process.exit(1);
      }
      const patch: Record<string, unknown> = {};
      patch[key] = value === 'true' ? true : value === 'false' ? false : value;
      writePrefs(patch as never);
      process.stdout.write(`set ${key} → ${value}\n`);
      process.exit(0);
      break;
    }
    case 'edit': {
      const file = path.join(home(), 'prefs.json');
      if (!fs.existsSync(file)) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, '{}\n', 'utf8');
      }
      const editor = process.env['EDITOR'] ?? (process.platform === 'win32' ? 'notepad' : 'nano');
      const r = spawnSync(editor, [file], { stdio: 'inherit' });
      process.exit(r.status ?? 0);
      break;
    }
    case 'keys': {
      // Show masked keys + their source.
      const status = listKeyStatus();
      for (const s of status) {
        if (s.source === 'env' || s.source === 'file') {
          // Re-resolve the value just so we can mask it.
          const keyMod = await import('../bridge/secret-store');
          const value = keyMod.readSecret(s.provider);
          process.stdout.write(`${s.provider.padEnd(12)} ${s.source.padEnd(6)} ${maskKey(value)}\n`);
        } else {
          process.stdout.write(`${s.provider.padEnd(12)} ${s.source}\n`);
        }
      }
      process.exit(0);
      break;
    }
    default:
      process.stderr.write('Usage: vellum config <list|get|set|edit|keys>\n');
      process.exit(1);
  }
}
