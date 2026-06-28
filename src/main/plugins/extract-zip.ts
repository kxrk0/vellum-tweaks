/**
 * Extract a ZIP archive into destDir using yauzl.
 *
 * Security constraints enforced:
 *  - Any entry whose normalised path starts with ".." or is absolute is rejected
 *    (zip-slip defence).
 *  - Directories are created lazily as needed; they are never created outside
 *    destDir.
 */
import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';

/** Promisify yauzl.open for a file path. */
function openZipFile(zipPath: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true, autoClose: true }, (err, zipfile) => {
      if (err || !zipfile) reject(err ?? new Error('Failed to open zip'));
      else resolve(zipfile);
    });
  });
}

/** Promisify yauzl.fromBuffer for in-memory data. */
function openZipBuffer(buf: Buffer): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buf, { lazyEntries: true }, (err, zipfile) => {
      if (err || !zipfile) reject(err ?? new Error('Failed to parse zip buffer'));
      else resolve(zipfile);
    });
  });
}

/**
 * Validate and normalise an entry filename against destDir.
 * Returns the resolved absolute output path, or throws if the entry would
 * escape the destination (zip-slip).
 */
function resolveEntryPath(destDir: string, entryName: string): string {
  // Normalise separators and strip leading slashes.
  const normalised = entryName.replace(/\\/g, '/').replace(/^\/+/, '');

  // Reject any component that is ".." — covers both "../../evil" and
  // "foo/../../evil" patterns.
  const parts = normalised.split('/');
  for (const part of parts) {
    if (part === '..') {
      throw new Error(`Zip-slip rejected: entry contains ".." component: ${entryName}`);
    }
  }

  const resolved = path.resolve(destDir, normalised);

  // Final guard: ensure the resolved path is still under destDir.
  if (!resolved.startsWith(path.resolve(destDir) + path.sep) && resolved !== path.resolve(destDir)) {
    throw new Error(`Zip-slip rejected: entry would escape destination: ${entryName}`);
  }

  return resolved;
}

/** Extract all entries from zipfile into destDir. */
async function extractEntries(zipfile: yauzl.ZipFile, destDir: string): Promise<void> {
  return new Promise((resolve, reject) => {
    zipfile.readEntry();

    zipfile.on('entry', (entry: yauzl.Entry) => {
      let outPath: string;
      try {
        outPath = resolveEntryPath(destDir, entry.fileName);
      } catch (e) {
        zipfile.close();
        reject(e);
        return;
      }

      if (/\/$/.test(entry.fileName)) {
        // Directory entry — create and move on.
        fs.mkdir(outPath, { recursive: true })
          .then(() => zipfile.readEntry())
          .catch(reject);
        return;
      }

      // File entry — ensure parent dir exists, then stream content.
      const parentDir = path.dirname(outPath);
      fs.mkdir(parentDir, { recursive: true })
        .then(() => {
          zipfile.openReadStream(entry, (err, readStream) => {
            if (err || !readStream) {
              reject(err ?? new Error(`No stream for entry ${entry.fileName}`));
              return;
            }
            const writeStream = createWriteStream(outPath);
            pipeline(readStream, writeStream)
              .then(() => zipfile.readEntry())
              .catch(reject);
          });
        })
        .catch(reject);
    });

    zipfile.on('end', resolve);
    zipfile.on('error', reject);
  });
}

/**
 * Extract a .zip file at zipPath into destDir.
 * Throws on zip-slip or any I/O error.
 */
export async function extractZipFile(zipPath: string, destDir: string): Promise<void> {
  const zipfile = await openZipFile(zipPath);
  await extractEntries(zipfile, destDir);
}

/**
 * Extract a .zip from an in-memory Buffer into destDir.
 * Throws on zip-slip or any I/O error.
 */
export async function extractZipBuffer(buf: Buffer, destDir: string): Promise<void> {
  const zipfile = await openZipBuffer(buf);
  await extractEntries(zipfile, destDir);
}
