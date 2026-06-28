/**
 * HubStatusBar — slim bottom strip surfacing extension-host state.
 * Left cluster: host indicator + activation summary. Remaining clusters:
 * contributed StatusBarItems (left/right aligned, priority-ordered), each
 * clickable to invoke its bound command. Applies the Ink & Gilt token system.
 */
import { useMemo } from 'react';
import { useExtHost } from '@/stores/exthost';
import type { ExtHostStatusBarItem } from '@shared/types';

/** Strip VS Code codicon tokens (`$(globe)`) — we don't ship the codicon font. */
function cleanText(text: string): string {
  return text.replace(/\$\(([^)]+)\)/g, '').replace(/\s{2,}/g, ' ').trim();
}

function StatusItem({ item }: { item: ExtHostStatusBarItem }) {
  const clickable = !!item.command;
  const label = cleanText(item.text);
  if (!label) return null;
  return (
    <button
      type="button"
      className="vlm-sb-item"
      data-clickable={clickable || undefined}
      title={item.tooltip || undefined}
      disabled={!clickable}
      onClick={clickable ? () => void window.api.extHost.invokeCommand(item.command!) : undefined}
      style={item.color ? { color: item.color } : undefined}
    >
      {label}
    </button>
  );
}

export function HubStatusBar() {
  const state = useExtHost((s) => s.state);

  const { left, right } = useMemo(() => {
    const byPriority = (a: ExtHostStatusBarItem, b: ExtHostStatusBarItem) => b.priority - a.priority;
    return {
      left: state.statusBarItems.filter((i) => i.alignment === 'left').sort(byPriority),
      right: state.statusBarItems.filter((i) => i.alignment === 'right').sort(byPriority),
    };
  }, [state.statusBarItems]);

  const active = state.activations.filter((a) => a.status === 'active').length;
  const failed = state.activations.filter((a) => a.status === 'failed').length;

  // Nothing to show until the host runs or contributes — keep chrome quiet.
  if (!state.running && state.activations.length === 0 && state.statusBarItems.length === 0) {
    return null;
  }

  return (
    <div className="vlm-statusbar" role="status">
      <div className="vlm-sb-cluster">
        <span className="vlm-sb-host" data-on={state.running || undefined} title="Extension host">
          <span className="vlm-sb-dot" />
          {state.running ? 'Extensions' : 'Host off'}
        </span>
        {active > 0 && <span className="vlm-sb-meta">{active} active</span>}
        {failed > 0 && <span className="vlm-sb-meta vlm-sb-meta-warn">{failed} failed</span>}
        {left.map((i) => <StatusItem key={i.id} item={i} />)}
      </div>
      <div className="vlm-sb-cluster vlm-sb-right">
        {right.map((i) => <StatusItem key={i.id} item={i} />)}
      </div>
    </div>
  );
}
