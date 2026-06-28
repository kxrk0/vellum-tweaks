/**
 * Shared Monaco utilities — language inference and Vellum dark theme.
 *
 * Centralised here so ToolCallCard (result preview) and DiffPreviewOverlay
 * share the same `langFromPath` mapping and `ensureVellumTheme` registration
 * without duplicating either.
 */
import type * as Monaco from 'monaco-editor';

/* ------------------------------------------------------------------ */
/* Language inference                                                   */
/* ------------------------------------------------------------------ */

const LANG_MAP: Record<string, string> = {
  ts:         'typescript',
  tsx:        'typescript',
  js:         'javascript',
  jsx:        'javascript',
  json:       'json',
  jsonc:      'json',
  css:        'css',
  scss:       'scss',
  less:       'less',
  html:       'html',
  htm:        'html',
  md:         'markdown',
  mdx:        'markdown',
  py:         'python',
  rb:         'ruby',
  go:         'go',
  rs:         'rust',
  java:       'java',
  c:          'c',
  cpp:        'cpp',
  sh:         'shell',
  bash:       'shell',
  zsh:        'shell',
  yaml:       'yaml',
  yml:        'yaml',
  toml:       'toml',
  xml:        'xml',
  svg:        'xml',
  sql:        'sql',
  graphql:    'graphql',
  dockerfile: 'dockerfile',
};

export function langFromPath(p: string): string {
  const ext = p.split('.').pop()?.toLowerCase() ?? '';
  // Handle bare `Dockerfile` with no extension
  if (!ext || p.toLowerCase().endsWith('dockerfile')) return 'dockerfile';
  return LANG_MAP[ext] ?? 'plaintext';
}

/* ------------------------------------------------------------------ */
/* Vellum-dark Monaco theme — registered once globally                  */
/* ------------------------------------------------------------------ */

let themeRegistered = false;

export function ensureVellumTheme(monaco: typeof Monaco): void {
  if (themeRegistered) return;
  themeRegistered = true;
  monaco.editor.defineTheme('vellum-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: '',           foreground: 'e4e4e4' },
      { token: 'comment',   foreground: '525252', fontStyle: 'italic' },
      { token: 'keyword',   foreground: 'a3a3a3', fontStyle: 'bold' },
      { token: 'string',    foreground: 'c4c4c4' },
      { token: 'number',    foreground: 'a8a8a8' },
      { token: 'type',      foreground: 'd4d4d4' },
      { token: 'class',     foreground: 'e4e4e4', fontStyle: 'bold' },
      { token: 'function',  foreground: 'cccccc' },
      { token: 'variable',  foreground: 'e4e4e4' },
      { token: 'operator',  foreground: '737373' },
      { token: 'delimiter', foreground: '525252' },
    ],
    colors: {
      'editor.background':                       '#0e0e0e',
      'editor.foreground':                       '#e4e4e4',
      'editor.lineHighlightBackground':          '#1d1d1d',
      'editor.lineHighlightBorder':              '#00000000',
      'editor.selectionBackground':              '#2c2c2c',
      'editor.inactiveSelectionBackground':      '#1f1f1f',
      'editorLineNumber.foreground':             '#404040',
      'editorLineNumber.activeForeground':       '#737373',
      'editorCursor.foreground':                 '#ffffff',
      'editorWhitespace.foreground':             '#2c2c2c',
      'editorIndentGuide.background1':           '#1f1f1f',
      'editorIndentGuide.activeBackground1':     '#2c2c2c',
      'editorBracketMatch.background':           '#2c2c2c',
      'editorBracketMatch.border':               '#404040',
      'editorWidget.background':                 '#161616',
      'editorWidget.border':                     '#2c2c2c',
      'editorSuggestWidget.background':          '#161616',
      'editorSuggestWidget.border':              '#2c2c2c',
      'editorSuggestWidget.selectedBackground':  '#1d1d1d',
      'input.background':                        '#1d1d1d',
      'input.border':                            '#2c2c2c',
      'editorWidget.foreground':                 '#e4e4e4',
      'scrollbarSlider.background':              '#2c2c2c80',
      'scrollbarSlider.hoverBackground':         '#40404080',
      'scrollbarSlider.activeBackground':        '#404040',
      'diffEditor.insertedTextBackground':       '#50e3c21a',
      'diffEditor.removedTextBackground':        '#ee00001a',
      'diffEditor.insertedLineBackground':       '#50e3c212',
      'diffEditor.removedLineBackground':        '#ee000012',
      'diffEditorGutter.insertedLineBackground': '#50e3c20d',
      'diffEditorGutter.removedLineBackground':  '#ee00000d',
    },
  });
}
