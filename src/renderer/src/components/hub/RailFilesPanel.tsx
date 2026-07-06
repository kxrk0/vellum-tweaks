import { useEffect, useMemo, useState } from 'react';
import { ChevronRight, FileText, Folder, Search } from 'lucide-react';
import { peekFile } from '@/lib/file-peek';
import { useGit } from '@/stores/git';
import { useChat } from '@/stores/chat';
import { useT } from '@/i18n';

/**
 * RailFilesPanel — the rail's files tab as a real folder tree (Cursor
 * register): directories first with a chevron, files peek on click, and
 * git-dirty paths carry a change dot. Typing in the filter switches to a
 * flat match list — search wants results, not folder archaeology.
 */

interface TreeDir {
  name: string;
  path: string;
  dirs: TreeDir[];
  files: Array<{ name: string; path: string }>;
}

function buildTree(files: Array<{ path: string; name: string }>): TreeDir {
  const root: TreeDir = { name: '', path: '', dirs: [], files: [] };
  const dirIndex = new Map<string, TreeDir>([['', root]]);

  const dirFor = (dirPath: string): TreeDir => {
    const hit = dirIndex.get(dirPath);
    if (hit) return hit;
    const slash = dirPath.lastIndexOf('/');
    const parent = dirFor(slash >= 0 ? dirPath.slice(0, slash) : '');
    const node: TreeDir = {
      name: slash >= 0 ? dirPath.slice(slash + 1) : dirPath,
      path: dirPath,
      dirs: [],
      files: [],
    };
    parent.dirs.push(node);
    dirIndex.set(dirPath, node);
    return node;
  };

  for (const f of files) {
    const norm = f.path.replace(/\\/g, '/');
    const slash = norm.lastIndexOf('/');
    const dir = dirFor(slash >= 0 ? norm.slice(0, slash) : '');
    dir.files.push({ name: slash >= 0 ? norm.slice(slash + 1) : norm, path: norm });
  }

  const sortNode = (node: TreeDir): void => {
    node.dirs.sort((a, b) => a.name.localeCompare(b.name));
    node.files.sort((a, b) => a.name.localeCompare(b.name));
    node.dirs.forEach(sortNode);
  };
  sortNode(root);
  return root;
}

function DirRow({ node, depth, open, onToggle }: {
  node: TreeDir; depth: number; open: boolean; onToggle(): void;
}) {
  const dirty = useGit((s) => s.dirHasChanges(node.path));
  return (
    <button
      type="button"
      className="vlm-rail-file-row vlm-rail-file-row--dir"
      style={{ paddingLeft: `${6 + depth * 14}px` }}
      onClick={onToggle}
      title={node.path}
    >
      {/* One glyph rotating beats two glyphs swapping — the fold reads as
          motion, not replacement. */}
      <ChevronRight
        size={12}
        className={`shrink-0 text-[var(--text-muted)] transition-transform duration-150 motion-reduce:transition-none ${open ? 'rotate-90' : ''}`}
        aria-hidden
      />
      <Folder size={12} className="shrink-0 text-[var(--text-tertiary)]" aria-hidden />
      <span className="min-w-0 flex-1 truncate text-left">{node.name}</span>
      {dirty && <span className="vlm-rail-file-dot" />}
    </button>
  );
}

function FileRow({ name, path, depth }: { name: string; path: string; depth: number }) {
  const status = useGit((s) => s.fileStatus(path));
  return (
    <button
      type="button"
      className="vlm-rail-file-row"
      // Files align with sibling folder NAMES (their rows carry a chevron).
      style={{ paddingLeft: `${6 + depth * 14 + 16}px` }}
      onClick={() => peekFile(path)}
      title={path}
    >
      <FileText size={12} className="shrink-0 text-[var(--text-muted)]" aria-hidden />
      <span className="min-w-0 flex-1 truncate text-left">{name}</span>
      {status && <span className="vlm-rail-file-dot" />}
    </button>
  );
}

function Branch({ node, depth, expanded, onToggle }: {
  node: TreeDir; depth: number; expanded: Set<string>; onToggle(path: string): void;
}) {
  return (
    <>
      {node.dirs.map((d) => {
        const open = expanded.has(d.path);
        return (
          <div key={d.path}>
            <DirRow node={d} depth={depth} open={open} onToggle={() => onToggle(d.path)} />
            {open && <Branch node={d} depth={depth + 1} expanded={expanded} onToggle={onToggle} />}
          </div>
        );
      })}
      {node.files.map((f) => (
        <FileRow key={f.path} name={f.name} path={f.path} depth={depth} />
      ))}
    </>
  );
}

export function RailFilesPanel() {
  const tt = useT();
  const [files, setFiles] = useState<Array<{ path: string; name: string }>>([]);
  const [loaded, setLoaded] = useState(false);
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  // Live signals: refetch when the git file set changes (created/deleted/
  // renamed paths surface in the 5s status poll) or the workspace root
  // flips. Mount-once left the tree stale — an agent-created file never
  // appeared until the panel was reopened.
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  const gitFileSig = useGit((s) => {
    const f = s.status?.files;
    if (!f) return '';
    return f.map((e) => e.path).sort().join('\n');
  });

  useEffect(() => {
    let cancelled = false;
    void window.api.workspace.getAllFiles()
      .then((f) => { if (!cancelled) setFiles(f); })
      .catch(() => { if (!cancelled) setFiles([]); })
      .finally(() => { if (!cancelled) setLoaded(true); });
    return () => { cancelled = true; };
  }, [workspaceRoot, gitFileSig]);

  const tree = useMemo(() => buildTree(files), [files]);

  const flat = useMemo(() => {
    const q = query.toLowerCase();
    if (!q) return null;
    return files.filter((f) => f.path.toLowerCase().includes(q)).slice(0, 200);
  }, [files, query]);

  const toggle = (path: string): void => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  return (
    <div className="vlm-rail-files">
      <div className="vlm-rail-files-search">
        <Search size={12} className="shrink-0 text-[var(--text-muted)]" aria-hidden />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={tt('rail.filterFiles')}
          className="vlm-rail-files-input"
        />
      </div>
      {flat ? (
        <>
          {flat.map((f) => (
            <button
              key={f.path}
              type="button"
              className="vlm-rail-file-row"
              onClick={() => peekFile(f.path)}
              title={f.path}
            >
              <FileText size={12} className="shrink-0 text-[var(--text-muted)]" aria-hidden />
              <span className="vlm-truncate-left min-w-0 flex-1 truncate">{f.path}</span>
            </button>
          ))}
          {flat.length === 0 && <div className="vlm-rail-empty">{tt('quickfile.noMatch', { query })}</div>}
        </>
      ) : loaded && files.length === 0 ? (
        <div className="vlm-rail-empty">{tt('rail.noFiles')}</div>
      ) : (
        <Branch node={tree} depth={0} expanded={expanded} onToggle={toggle} />
      )}
    </div>
  );
}
