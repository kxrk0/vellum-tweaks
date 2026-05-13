import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { cn } from '@/lib/cn';
import { Popover } from './Popover';

/** Keyboard nav API surfaced to ChatInput via navRef. */
export interface MentionDropdownNav {
  navigate(dir: 1 | -1): void;
  confirm(): void;
}

interface FileItem {
  path: string;
  name: string;
}

/** Special sentinel — selected when the user picks the @codebase row. */
export const CODEBASE_MENTION = '@codebase' as const;

interface Props {
  open: boolean;
  query: string;
  anchorEl: HTMLElement | null;
  onSelect(file: FileItem | typeof CODEBASE_MENTION): void;
  onOpenChange(open: boolean): void;
  navRef: MutableRefObject<MentionDropdownNav | null>;
}

/**
 * Fuzzy-filters a file list by the query string.
 * Ranks items where the query appears as a contiguous substring in the name
 * above those where it only matches in the full path.
 */
function fuzzyMatchFiles(query: string, files: FileItem[]): FileItem[] {
  if (!query) return files.slice(0, 80);
  const lower = query.toLowerCase();
  const nameHits: FileItem[] = [];
  const pathHits: FileItem[] = [];
  for (const f of files) {
    if (f.name.toLowerCase().includes(lower)) {
      nameHits.push(f);
    } else if (f.path.toLowerCase().includes(lower)) {
      pathHits.push(f);
    }
  }
  return [...nameHits, ...pathHits].slice(0, 80);
}

/**
 * `@`-mention file autocomplete — mirrors SlashDropdown in layout and
 * keyboard contract. Opens above the ChatInput when the user types `@`
 * and narrows results as they keep typing.
 *
 * Index 0 is always the special `@codebase` row (shown when query is empty
 * or starts with "codebase"). File results follow at index 1+.
 */
export function MentionDropdown({
  open,
  query,
  anchorEl,
  onSelect,
  onOpenChange,
  navRef
}: Props) {
  const [allFiles, setAllFiles] = useState<FileItem[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  // Show @codebase row when query is empty or the partial matches "codebase".
  const showCodebaseRow = 'codebase'.startsWith(query.toLowerCase()) || query === '';

  // Fetch file list once when the dropdown first opens.
  useEffect(() => {
    if (!open) return;
    void window.api.workspace.getAllFiles().then((files) => {
      setAllFiles(files);
    });
  }, [open]);

  // Memoize the fuzzy filter — without this it ran on EVERY parent render
  // (and ChatInput re-renders on every keystroke), scanning every file in
  // the workspace each time. Now only re-runs when query / file list changes.
  const fileMatches = useMemo(() => fuzzyMatchFiles(query, allFiles), [query, allFiles]);

  // Total navigable rows: optional @codebase row + file matches.
  const totalRows = (showCodebaseRow ? 1 : 0) + fileMatches.length;
  // File rows start at this list index.
  const fileOffset = showCodebaseRow ? 1 : 0;

  // Reset highlight on query / open change.
  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  // Scroll highlighted row into view.
  useEffect(() => {
    if (!listRef.current) return;
    const active = listRef.current.querySelector<HTMLElement>('[data-active="true"]');
    active?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  // Keep navRef in sync.
  useEffect(() => {
    if (!open) {
      navRef.current = null;
      return;
    }
    navRef.current = {
      navigate(dir) {
        setActiveIndex((i) => {
          const next = i + dir;
          if (next < 0) return Math.max(0, totalRows - 1);
          if (next >= totalRows) return 0;
          return next;
        });
      },
      confirm() {
        if (showCodebaseRow && activeIndex === 0) {
          onSelect(CODEBASE_MENTION);
          return;
        }
        const file = fileMatches[activeIndex - fileOffset];
        if (file) onSelect(file);
      }
    };
  }, [open, fileMatches, fileOffset, showCodebaseRow, totalRows, activeIndex, navRef, onSelect]);

  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      anchorEl={anchorEl}
      side="top"
      align="start"
      width={360}
      maxHeight={300}
    >
      <div aria-label="File mentions">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border-faint px-3 py-1.5">
          <span className="vlm-mono-caps text-[9.5px]">Mentions</span>
          <span className="vlm-mono-caps text-[9.5px]">{totalRows}</span>
        </div>

        <div
          ref={listRef}
          role="listbox"
          aria-label="Mention options"
          className="flex-1 overflow-y-auto py-1"
        >
          {/* @codebase special row — always first when visible */}
          {showCodebaseRow && (
            <button
              type="button"
              role="option"
              aria-selected={activeIndex === 0}
              data-active={activeIndex === 0}
              onMouseEnter={() => setActiveIndex(0)}
              onClick={() => onSelect(CODEBASE_MENTION)}
              className={cn(
                'relative flex w-full flex-col gap-0.5 px-3 py-2 text-left transition-colors',
                'hover:bg-bg-elevated focus:outline-none',
                activeIndex === 0 && 'bg-bg-elevated'
              )}
            >
              {activeIndex === 0 && (
                <span
                  aria-hidden
                  className="absolute left-0 inset-y-[6px] w-[2px] rounded-r-full"
                  style={{
                    background: 'linear-gradient(180deg, #ffffff 0%, #d4d4d4 100%)',
                    boxShadow: '0 0 6px rgba(255,255,255,0.25)'
                  }}
                />
              )}
              <span
                className={cn(
                  'font-mono text-[12.5px] font-medium',
                  activeIndex === 0 ? 'text-text-primary' : 'text-text-secondary'
                )}
              >
                @codebase
              </span>
              <span className="truncate text-[11px] leading-snug text-text-tertiary">
                Search the entire codebase semantically
              </span>
            </button>
          )}

          {/* File list */}
          {allFiles.length === 0 && open && !showCodebaseRow && (
            <div className="px-3 py-4 text-center text-[12px] text-text-tertiary">
              Loading…
            </div>
          )}
          {allFiles.length > 0 && fileMatches.length === 0 && !showCodebaseRow && (
            <div className="px-3 py-4 text-center text-[12px] text-text-tertiary">
              No files match &ldquo;{query}&rdquo;
            </div>
          )}
          {fileMatches.map((file, i) => {
            const rowIdx = fileOffset + i;
            return (
              <button
                key={file.path}
                type="button"
                role="option"
                aria-selected={rowIdx === activeIndex}
                data-active={rowIdx === activeIndex}
                onMouseEnter={() => setActiveIndex(rowIdx)}
                onClick={() => onSelect(file)}
                className={cn(
                  'relative flex w-full flex-col gap-0.5 px-3 py-2 text-left transition-colors',
                  'hover:bg-bg-elevated focus:outline-none',
                  rowIdx === activeIndex && 'bg-bg-elevated'
                )}
              >
                {rowIdx === activeIndex && (
                  <span
                    aria-hidden
                    className="absolute left-0 inset-y-[6px] w-[2px] rounded-r-full"
                    style={{
                      background: 'linear-gradient(180deg, #ffffff 0%, #d4d4d4 100%)',
                      boxShadow: '0 0 6px rgba(255,255,255,0.25)'
                    }}
                  />
                )}
                <span
                  className={cn(
                    'font-mono text-[12.5px] font-medium',
                    rowIdx === activeIndex ? 'text-text-primary' : 'text-text-secondary'
                  )}
                >
                  {file.name}
                </span>
                <span className="truncate text-[11px] leading-snug text-text-tertiary">
                  {file.path}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </Popover>
  );
}
