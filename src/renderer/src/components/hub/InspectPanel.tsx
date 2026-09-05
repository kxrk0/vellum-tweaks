import { useChat } from '@/stores/chat';
import { useInspect } from '@/stores/inspect';
import { useT } from '@/i18n';
import { ToolCallCard } from '../ToolCallCard';
import { SubagentsFor } from '../chat/SubagentRow';

/**
 * The rail's Inspect tab: the one step the reader clicked, in full. The card
 * that used to open inside the transcript opens here instead, always
 * expanded; a dispatch shows its children under it.
 */
export function InspectPanel() {
  const tt = useT();
  const toolId = useInspect((s) => s.toolId);
  const tool = useChat((s) => (toolId ? s.toolCalls[toolId] : undefined));
  if (!tool) {
    return <div className="vlm-inspect-empty">{tt('inspect.empty')}</div>;
  }
  return (
    <div className="vlm-inspect">
      <ToolCallCard toolId={tool.id} forceOpen />
      <SubagentsFor toolId={tool.id} />
    </div>
  );
}
