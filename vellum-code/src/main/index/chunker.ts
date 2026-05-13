import * as crypto from 'node:crypto';
import * as path from 'node:path';

export interface CodeChunk {
  id: string;
  path: string; // relative
  startLine: number;
  endLine: number;
  kind: 'function' | 'class' | 'method' | 'interface' | 'type' | 'arrow' | 'block';
  name: string;
  content: string;
  language: string;
}

const TS_JS_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs']);

/**
 * Walk forward from `startIdx` tracking brace depth until balanced.
 * Returns the line index of the closing brace, or -1 if not found.
 */
function findClosingBrace(lines: string[], startIdx: number): number {
  let depth = 0;
  let opened = false;
  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i] ?? '';
    for (const ch of line) {
      if (ch === '{') {
        depth++;
        opened = true;
      } else if (ch === '}') {
        depth--;
        if (opened && depth === 0) return i;
      }
    }
  }
  return -1;
}

const MAX_CHUNK_LINES = 100;

/** Split a large slice into MAX_CHUNK_LINES-capped sub-chunks. */
function splitBlock(
  lines: string[],
  startLine: number,
  endLine: number,
  kind: CodeChunk['kind'],
  name: string,
  relPath: string,
  language: string
): CodeChunk[] {
  const chunks: CodeChunk[] = [];
  let cursor = startLine;
  let part = 0;
  while (cursor <= endLine) {
    const blockEnd = Math.min(cursor + MAX_CHUNK_LINES - 1, endLine);
    const content = lines.slice(cursor, blockEnd + 1).join('\n');
    const chunkName = part === 0 ? name : `${name}#${part}`;
    chunks.push({
      id: chunkId(relPath, cursor, content),
      path: relPath,
      startLine: cursor,
      endLine: blockEnd,
      kind,
      name: chunkName,
      content,
      language
    });
    cursor = blockEnd + 1;
    part++;
  }
  return chunks;
}

function chunkId(relPath: string, startLine: number, content: string): string {
  return crypto
    .createHash('sha256')
    .update(`${relPath}:${startLine}:${content}`)
    .digest('hex')
    .slice(0, 32);
}

/**
 * Regex-based chunker for TypeScript / JavaScript.
 *
 * Recognises:
 *  - `function name(` / `async function name(`
 *  - `export function name(` / `export default function name(`
 *  - `export async function name(`
 *  - `class Name` / `abstract class Name`
 *  - `interface Name`
 *  - `type Name =`
 *  - Named arrow functions: `const name = (...) =>`
 *  - Named function expressions: `const name = function(`
 *  - Methods inside classes/objects: indented `name(` or `async name(`
 */
function chunkTsJs(lines: string[], relPath: string, language: string): CodeChunk[] {
  const chunks: CodeChunk[] = [];
  const covered = new Uint8Array(lines.length); // avoid double-emitting lines

  const PATTERNS: Array<{
    re: RegExp;
    kind: CodeChunk['kind'];
    nameGroup: number;
  }> = [
    // class declarations
    {
      re: /^(?:export\s+)?(?:abstract\s+)?class\s+(\w+)/,
      kind: 'class',
      nameGroup: 1
    },
    // interface declarations
    {
      re: /^(?:export\s+)?interface\s+(\w+)/,
      kind: 'interface',
      nameGroup: 1
    },
    // type aliases
    {
      re: /^(?:export\s+)?type\s+(\w+)\s*[<=]/,
      kind: 'type',
      nameGroup: 1
    },
    // export default function / export function / function
    {
      re: /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+(\w+)/,
      kind: 'function',
      nameGroup: 1
    },
    // named arrow / function expression: const/let/var name = ...
    {
      re: /^(?:export\s+)?(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s+)?(?:\([^)]*\)|[^=\s]+)\s*=>/,
      kind: 'arrow',
      nameGroup: 1
    },
    {
      re: /^(?:export\s+)?(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s+)?function/,
      kind: 'function',
      nameGroup: 1
    }
  ];

  // Method pattern — matches indented method declarations inside a class body.
  const METHOD_RE = /^(\s{2,}|\t)(?:(?:public|private|protected|static|async|override)\s+)*(\w+)\s*[(<]/;

  for (let i = 0; i < lines.length; i++) {
    if (covered[i]) continue;
    const line = lines[i] ?? '';
    const trimmed = line.trimStart();

    // Try top-level patterns first.
    let matched = false;
    for (const { re, kind, nameGroup } of PATTERNS) {
      const m = trimmed.match(re);
      if (!m) continue;
      const name = m[nameGroup] ?? 'anonymous';

      // For type aliases without braces, capture up to semicolon / end of block.
      if (kind === 'type') {
        // Multi-line type: ends at next blank line or semicolon-terminated line.
        let end = i;
        for (let j = i; j < Math.min(i + 30, lines.length); j++) {
          const l = lines[j] ?? '';
          end = j;
          if (l.trimEnd().endsWith(';') || (j > i && l.trim() === '')) break;
        }
        const content = lines.slice(i, end + 1).join('\n');
        chunks.push({
          id: chunkId(relPath, i, content),
          path: relPath,
          startLine: i,
          endLine: end,
          kind,
          name,
          content,
          language
        });
        covered.fill(1, i, end + 1);
        matched = true;
        i = end;
        break;
      }

      // For everything with a body (braces).
      const end = findClosingBrace(lines, i);
      if (end === -1) break;

      // Sub-chunks if too large.
      const sub = splitBlock(lines, i, end, kind, name, relPath, language);
      chunks.push(...sub);
      covered.fill(1, i, end + 1);
      matched = true;
      i = end;
      break;
    }

    if (!matched) {
      // Check for method-like lines inside indented context.
      const mm = line.match(METHOD_RE);
      if (mm) {
        const name = mm[2] ?? 'method';
        // Skip common keywords that aren't method names.
        const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'new']);
        if (!KEYWORDS.has(name)) {
          const end = findClosingBrace(lines, i);
          if (end !== -1 && !covered[i]) {
            const sub = splitBlock(lines, i, end, 'method', name, relPath, language);
            chunks.push(...sub);
            covered.fill(1, i, end + 1);
            i = end;
          }
        }
      }
    }
  }

  // Emit any uncovered lines as block chunks.
  let blockStart = -1;
  for (let i = 0; i <= lines.length; i++) {
    const atEnd = i === lines.length;
    const isCovered = !atEnd && covered[i];
    if (!isCovered && blockStart === -1) {
      blockStart = i;
    } else if ((isCovered || atEnd) && blockStart !== -1) {
      const end = i - 1;
      // Skip trivially empty residue (blank/comment lines only).
      const slice = lines.slice(blockStart, end + 1);
      const nonEmpty = slice.filter((l) => l.trim().length > 0);
      if (nonEmpty.length > 0) {
        const sub = splitBlock(lines, blockStart, end, 'block', '(module)', relPath, language);
        chunks.push(...sub);
      }
      blockStart = -1;
    }
  }

  // Sort by start line.
  chunks.sort((a, b) => a.startLine - b.startLine);
  return chunks;
}

/** Generic line-block chunker — one chunk per ~50 lines. */
function chunkGeneric(lines: string[], relPath: string, language: string): CodeChunk[] {
  const BLOCK = 50;
  const chunks: CodeChunk[] = [];
  for (let i = 0; i < lines.length; i += BLOCK) {
    const end = Math.min(i + BLOCK - 1, lines.length - 1);
    const content = lines.slice(i, end + 1).join('\n');
    chunks.push({
      id: chunkId(relPath, i, content),
      path: relPath,
      startLine: i,
      endLine: end,
      kind: 'block',
      name: `block@${i}`,
      content,
      language
    });
  }
  return chunks;
}

export class Chunker {
  /**
   * Chunk a file's content into AST-aware chunks.
   * Falls back to whole-file block-chunking when language is not supported.
   */
  async chunk(absPath: string, content: string, language: string): Promise<CodeChunk[]> {
    const ext = path.extname(absPath).toLowerCase();
    const lines = content.split('\n');
    const root = absPath; // caller holds the workspace root; we receive absPath as-is
    const relPath = absPath; // VectorStore normalises later; keep as provided

    if (TS_JS_EXTENSIONS.has(ext)) {
      const chunks = chunkTsJs(lines, relPath, language);
      return chunks.length > 0 ? chunks : chunkGeneric(lines, relPath, language);
    }

    return chunkGeneric(lines, relPath, language);
  }
}
