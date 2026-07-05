import { useEffect, useMemo, useState } from 'react';
import { FileText, Search } from 'lucide-react';
import { peekFile } from '@/lib/file-peek';
import { useT } from '@/i18n';

/**
 * RailFilesPanel — the rail's files tab: a flat, filterable workspace file
 * list (the tree lives in the editor surface; the rail wants glanceable +
 * click-to-peek, which a filter box serves better than nested folders).
 */
export function RailFilesPanel() {
  const tt = useT();
  const [files, setFiles] = useState<Array<{ path: string; name: string }>>([]);
  const [query, setQuery] = useState('');

  useEffect(() => {
    void window.api.workspace.getAllFiles()
      .then(setFiles)
      .catch(() => setFiles([]));
  }, []);

  const shown = useMemo(() => {
    const q = query.toLowerCase();
    const base = q
      ? files.filter((f) => f.path.toLowerCase().includes(q))
      : files;
    return base.slice(0, 200);
  }, [files, query]);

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
      {shown.map((f) => (
        <button
          key={f.path}
          type="button"
          className="vlm-rail-file-row"
          onClick={() => peekFile(f.path)}
          title={f.path}
        >
          <FileText size={12} className="shrink-0 text-[var(--text-muted)]" aria-hidden />
          <span className="min-w-0 flex-1 truncate text-left">{f.path}</span>
        </button>
      ))}
      {shown.length === 0 && <div className="vlm-rail-empty">{tt('quickfile.noMatch', { query })}</div>}
    </div>
  );
}
