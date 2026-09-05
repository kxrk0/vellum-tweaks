import { Text } from 'lucide-react';

/**
 * NarrationLine — what the model said between two steps, as one quiet
 * line among them. It is not the answer (the answer is the turn's last
 * prose and renders in full); it is the model narrating its next move, and
 * six of those in a row used to read as six paragraphs of reply. Two lines
 * at most, the whole text on hover.
 */
export function NarrationLine({ text }: { text: string }) {
  const flat = text.replace(/\s+/g, ' ').trim();
  return (
    <div className="vlm-run-narration" title={flat}>
      <Text className="vlm-run-icon" strokeWidth={1.7} aria-hidden />
      <span className="vlm-run-narration-text">{flat}</span>
    </div>
  );
}
