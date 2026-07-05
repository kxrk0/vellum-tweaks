/**
 * Global vitest setup (node suite). electron-log's file transport writes to
 * the REAL per-user log (%APPDATA%/vellum-code/logs/main.log) even under
 * tests — api-server suites were spraying start/stop lines into the
 * production log users (and we) read for diagnosis. Kill file output for
 * the whole test run; console transport stays for -t debugging.
 */
import log from 'electron-log';
// core/logger.ts wraps 'electron-log/main' — a SEPARATE instance from the
// default 'electron-log' export. Silence both.
import logMain from 'electron-log/main';

log.transports.file.level = false;
logMain.transports.file.level = false;
