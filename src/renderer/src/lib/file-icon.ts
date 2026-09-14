import {
  Braces,
  Code2,
  Database,
  FileCode,
  FileText,
  Image,
  Palette,
  Settings2,
  Terminal,
  File,
} from 'lucide-react';

/**
 * The mark a file wears when the answer names it.
 *
 * One icon system (lucide, the project's), one stroke weight, monochrome —
 * the mark says WHAT KIND of file this is, and the ink stays the prose's. A
 * markup file gets the angle brackets, a stylesheet a swatch, a script a
 * terminal: the distinctions a reader actually makes when they skim a reply
 * for the file they care about.
 *
 * Unknown extensions get the plain file mark rather than a guess — naming a
 * `.frx` a code file would be an invention, and the reader can see the
 * extension for themselves.
 */
const BY_EXTENSION: Record<string, typeof FileText> = {
  // Markup — the angle brackets.
  html: Code2, htm: Code2, xhtml: Code2, xml: Code2, svg: Code2,
  vue: Code2, svelte: Code2, astro: Code2, hbs: Code2, ejs: Code2,
  // Source.
  ts: FileCode, tsx: FileCode, js: FileCode, jsx: FileCode, mjs: FileCode, cjs: FileCode,
  mts: FileCode, cts: FileCode, py: FileCode, rb: FileCode, go: FileCode, rs: FileCode,
  java: FileCode, kt: FileCode, swift: FileCode, c: FileCode, h: FileCode, cc: FileCode,
  cpp: FileCode, hpp: FileCode, cs: FileCode, php: FileCode, lua: FileCode, dart: FileCode,
  ex: FileCode, exs: FileCode, scala: FileCode, zig: FileCode, m: FileCode, mm: FileCode,
  // Data.
  json: Braces, jsonc: Braces, json5: Braces, ndjson: Braces,
  // Style.
  css: Palette, scss: Palette, sass: Palette, less: Palette, styl: Palette,
  // Config.
  yml: Settings2, yaml: Settings2, toml: Settings2, ini: Settings2, conf: Settings2,
  env: Settings2, properties: Settings2, editorconfig: Settings2, gitignore: Settings2,
  vellumignore: Settings2, npmrc: Settings2, nvmrc: Settings2, gitattributes: Settings2,
  // Shell.
  sh: Terminal, bash: Terminal, zsh: Terminal, fish: Terminal,
  ps1: Terminal, psm1: Terminal, bat: Terminal, cmd: Terminal,
  // Stores.
  sql: Database, db: Database, sqlite: Database, prisma: Database,
  // Pictures.
  png: Image, jpg: Image, jpeg: Image, gif: Image, webp: Image, avif: Image,
  ico: Image, bmp: Image, tiff: Image,
  // Words.
  md: FileText, mdx: FileText, markdown: FileText, txt: FileText, rst: FileText,
  csv: FileText, tsv: FileText, log: FileText, lock: FileText,
};

/** Files that ARE their name — no extension to read. */
const BY_NAME: Record<string, typeof FileText> = {
  dockerfile: Settings2,
  makefile: Terminal,
  procfile: Terminal,
  gemfile: FileCode,
  rakefile: FileCode,
  'cargo.lock': FileText,
  'package-lock.json': Braces,
};

export function iconForFile(path: string): typeof FileText {
  const name = (path.split(/[\\/]/).pop() ?? path).toLowerCase();
  const byName = BY_NAME[name];
  if (byName) return byName;
  // A dotfile's NAME is its kind: `.env`, `.gitignore`, `.editorconfig` have
  // nothing before the dot, and reading the leading dot as "no extension"
  // gave every one of them the blank mark.
  const dot = name.lastIndexOf('.');
  if (dot < 0) return File;
  return BY_EXTENSION[dot === 0 ? name.slice(1) : name.slice(dot + 1)] ?? File;
}
