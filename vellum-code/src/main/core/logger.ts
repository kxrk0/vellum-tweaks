import path from 'node:path';
import { app } from 'electron';
import log from 'electron-log/main';

let initialized = false;

export function initLogger(): void {
  if (initialized) return;
  initialized = true;

  const logDir = path.join(app.getPath('userData'), 'logs');
  log.transports.file.resolvePathFn = () => path.join(logDir, 'main.log');
  log.transports.file.maxSize = 5 * 1024 * 1024;
  log.transports.file.archiveLogFn = (oldLog) => {
    const info = path.parse(oldLog.toString());
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const archived = path.join(info.dir, `${info.name}.${stamp}${info.ext}`);
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('node:fs').renameSync(oldLog, archived);
    } catch {
      /* noop */
    }
  };
  log.transports.file.format = '[{y}-{m}-{d} {h}:{i}:{s}.{ms}] [{level}] {text}';
  log.transports.console.format = '[{level}] {text}';
  log.transports.console.level = process.env.NODE_ENV === 'development' ? 'debug' : 'info';
  log.transports.file.level = 'info';

  log.initialize();
  log.info(`Logger initialized. Logs at: ${logDir}`);
}

export const logger = log;
