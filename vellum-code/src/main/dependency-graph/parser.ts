import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { WorkspaceService } from '../workspace/service';

export interface GraphNode {
  id: string;        // workspace-relative path (POSIX)
  size: number;      // file size bytes
  language: string;
  exports: string[]; // top-level export names (best-effort)
}

export interface GraphEdge {
  from: string; // workspace-relative path
  to: string;   // workspace-relative path
  kind: 'static' | 'dynamic' | 'type-only';
}

export interface DependencyGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  workspaceRoot: string;
  builtAt: number;
}

// ── Regex patterns ────────────────────────────────────────────────────────────

// import type { ... } from '...'   →  type-only
const RE_TYPE_IMPORT = /import\s+type\s+[^'"]*from\s+['"]([^'"]+)['"]/g;
// import ... from '...'            →  static
const RE_STATIC_IMPORT = /\bimport\s+(?:type\s+)?[^'"(]*from\s+['"]([^'"]+)['"]/g;
// import('...')                     →  dynamic
const RE_DYNAMIC_IMPORT = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
// require('...')                    →  static (CommonJS)
const RE_REQUIRE = /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

// export declarations (best-effort)
const RE_NAMED_EXPORT = /^export\s+(?:const|let|var|function|class|type|interface|enum|abstract\s+class)\s+(\w+)/gm;
const RE_DEFAULT_EXPORT = /^export\s+default\s+(?:function|class)\s+(\w+)/gm;

const TS_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs']);

function detectLanguage(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    '.ts': 'typescript', '.tsx': 'typescriptreact',
    '.js': 'javascript', '.jsx': 'javascriptreact',
    '.mts': 'typescript', '.cts': 'typescript',
    '.mjs': 'javascript', '.cjs': 'javascript',
    '.py': 'python', '.rs': 'rust', '.go': 'go',
    '.css': 'css', '.json': 'json', '.md': 'markdown',
  };
  return map[ext] ?? 'plaintext';
}

function normaliseSlashes(p: string): string {
  return p.replace(/\\/g, '/');
}

/**
 * Resolve a specifier from `fromFile` (workspace-relative) to a
 * workspace-relative target. Returns null for node_modules or unresolvable.
 */
function resolveSpecifier(
  specifier: string,
  fromFile: string,
  workspaceRoot: string,
  allPaths: Set<string>
): string | null {
  // Skip bare specifiers (node_modules, built-ins, etc.)
  if (!specifier.startsWith('.') && !specifier.startsWith('/')) return null;

  const fromAbs = path.join(workspaceRoot, fromFile);
  const fromDir = path.dirname(fromAbs);
  const rawAbs = path.resolve(fromDir, specifier);
  const rel = normaliseSlashes(path.relative(workspaceRoot, rawAbs));

  // Direct match
  if (allPaths.has(rel)) return rel;

  // Try common extensions
  for (const ext of ['.ts', '.tsx', '.js', '.jsx', '.mts', '.mjs']) {
    const candidate = rel + ext;
    if (allPaths.has(candidate)) return candidate;
  }

  // Try index variants
  for (const ext of ['.ts', '.tsx', '.js', '.jsx']) {
    const candidate = rel + '/index' + ext;
    if (allPaths.has(candidate)) return candidate;
  }

  return null;
}

function extractExports(content: string): string[] {
  const names: string[] = [];
  let m: RegExpExecArray | null;

  RE_NAMED_EXPORT.lastIndex = 0;
  while ((m = RE_NAMED_EXPORT.exec(content)) !== null) {
    if (m[1]) names.push(m[1]);
  }
  RE_DEFAULT_EXPORT.lastIndex = 0;
  while ((m = RE_DEFAULT_EXPORT.exec(content)) !== null) {
    if (m[1]) names.push(m[1]);
  }

  // Re-export: export { Foo, Bar } from '...' — grab Foo, Bar
  const reExportRe = /^export\s+\{([^}]+)\}/gm;
  while ((m = reExportRe.exec(content)) !== null) {
    for (const part of (m[1] ?? '').split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop()?.trim();
      if (name) names.push(name);
    }
  }

  return [...new Set(names)];
}

export class DependencyGraphParser {
  constructor(private workspace: WorkspaceService) {}

  async build(): Promise<DependencyGraph> {
    const root = this.workspace.getRoot();
    if (!root) return { nodes: [], edges: [], workspaceRoot: '', builtAt: Date.now() };

    const flatFiles = await this.workspace.getAllFiles();
    const allPaths = new Set(flatFiles.map((f) => f.path));

    const nodes: GraphNode[] = [];
    const edges: GraphEdge[] = [];

    for (const file of flatFiles) {
      const ext = path.extname(file.name).toLowerCase();
      const lang = detectLanguage(file.path);
      const absPath = path.join(root, file.path);

      let size = 0;
      let content = '';
      try {
        const stat = await fs.stat(absPath);
        size = stat.size;
        if (TS_EXTENSIONS.has(ext)) {
          content = await fs.readFile(absPath, 'utf-8');
        }
      } catch {
        // unreadable — still include the node
      }

      const exports = content ? extractExports(content) : [];
      nodes.push({ id: file.path, size, language: lang, exports });

      if (!content) continue;

      // Collect type-only imports first so we can classify correctly
      const typeOnlyTargets = new Set<string>();
      RE_TYPE_IMPORT.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = RE_TYPE_IMPORT.exec(content)) !== null) {
        if (m[1]) typeOnlyTargets.add(m[1]);
      }

      const addEdge = (specifier: string, kind: GraphEdge['kind']): void => {
        const resolved = resolveSpecifier(specifier, file.path, root, allPaths);
        if (!resolved || resolved === file.path) return;
        edges.push({ from: file.path, to: resolved, kind });
      };

      // Dynamic imports
      RE_DYNAMIC_IMPORT.lastIndex = 0;
      while ((m = RE_DYNAMIC_IMPORT.exec(content)) !== null) {
        if (m[1]) addEdge(m[1], 'dynamic');
      }

      // Static imports (includes re-parsed type imports — we'll classify below)
      RE_STATIC_IMPORT.lastIndex = 0;
      while ((m = RE_STATIC_IMPORT.exec(content)) !== null) {
        if (!m[1]) continue;
        const spec = m[1];
        const kind: GraphEdge['kind'] = typeOnlyTargets.has(spec) ? 'type-only' : 'static';
        addEdge(spec, kind);
      }

      // CommonJS require
      RE_REQUIRE.lastIndex = 0;
      while ((m = RE_REQUIRE.exec(content)) !== null) {
        if (m[1]) addEdge(m[1], 'static');
      }
    }

    // Deduplicate edges (from+to+kind)
    const seen = new Set<string>();
    const deduped = edges.filter((e) => {
      const key = `${e.from}→${e.to}:${e.kind}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    return { nodes, edges: deduped, workspaceRoot: root, builtAt: Date.now() };
  }

  async updateFile(absPath: string, graph: DependencyGraph): Promise<DependencyGraph> {
    const root = graph.workspaceRoot;
    if (!root) return graph;

    const relPath = normaliseSlashes(path.relative(root, absPath));
    const ext = path.extname(absPath).toLowerCase();
    const allPaths = new Set(graph.nodes.map((n) => n.id));

    // Remove stale node + edges for this file
    const nodes = graph.nodes.filter((n) => n.id !== relPath);
    const edges = graph.edges.filter((e) => e.from !== relPath);

    let size = 0;
    let content = '';
    let accessible = true;
    try {
      const stat = await fs.stat(absPath);
      size = stat.size;
      if (TS_EXTENSIONS.has(ext)) {
        content = await fs.readFile(absPath, 'utf-8');
      }
    } catch {
      accessible = false;
    }

    if (!accessible) {
      // File deleted — just return graph with node/edges removed
      return { ...graph, nodes, edges };
    }

    const lang = detectLanguage(relPath);
    const exports = content ? extractExports(content) : [];
    nodes.push({ id: relPath, size, language: lang, exports });

    if (content && TS_EXTENSIONS.has(ext)) {
      const typeOnlyTargets = new Set<string>();
      RE_TYPE_IMPORT.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = RE_TYPE_IMPORT.exec(content)) !== null) {
        if (m[1]) typeOnlyTargets.add(m[1]);
      }

      const addEdge = (specifier: string, kind: GraphEdge['kind']): void => {
        const resolved = resolveSpecifier(specifier, relPath, root, allPaths);
        if (!resolved || resolved === relPath) return;
        edges.push({ from: relPath, to: resolved, kind });
      };

      RE_DYNAMIC_IMPORT.lastIndex = 0;
      while ((m = RE_DYNAMIC_IMPORT.exec(content)) !== null) {
        if (m[1]) addEdge(m[1], 'dynamic');
      }
      RE_STATIC_IMPORT.lastIndex = 0;
      while ((m = RE_STATIC_IMPORT.exec(content)) !== null) {
        if (!m[1]) continue;
        const kind: GraphEdge['kind'] = typeOnlyTargets.has(m[1]) ? 'type-only' : 'static';
        addEdge(m[1], kind);
      }
      RE_REQUIRE.lastIndex = 0;
      while ((m = RE_REQUIRE.exec(content)) !== null) {
        if (m[1]) addEdge(m[1], 'static');
      }
    }

    return { ...graph, nodes, edges };
  }
}
