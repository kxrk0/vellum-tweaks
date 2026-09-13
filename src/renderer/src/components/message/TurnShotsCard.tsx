import { useState } from 'react';
import { ImageLightbox } from './ImageLightbox';

export interface ShotRef {
  mediaType: string;
  base64: string;
  caption?: string;
}

/**
 * TurnShotsCard — the screenshots a turn actually took, in the order it took
 * them.
 *
 * This replaced BEFORE / AFTER (user call 2026-09-13). That card took the
 * first and last image of a turn and labelled them as two states of one page,
 * which is a claim the data cannot support: nothing said the two captures
 * were of the same target, and the common design-loop turn shoots desktop at
 * 1280 and mobile at 390 — two views, labelled as a change. A label that is
 * right by luck is worse than no label, because the reader trusts it.
 *
 * So the card says the one thing it knows: here is what the agent looked at.
 * Each frame carries its own caption — the tool writes the URL and the pixel
 * size into it — and clicking one opens it full size.
 */
export function TurnShotsCard({ shots }: { shots: ShotRef[] }) {
  const [zoomed, setZoomed] = useState<ShotRef | null>(null);
  if (shots.length === 0) return null;

  return (
    <>
      <div className="vlm-turn-shots">
        {shots.map((shot, i) => (
          <figure key={i} className="vlm-turn-shot">
            <img
              src={`data:${shot.mediaType};base64,${shot.base64}`}
              alt={shot.caption ?? 'screenshot'}
              title={shot.caption}
              className="vlm-turn-shot-img"
              onClick={() => setZoomed(shot)}
            />
            {shot.caption && <figcaption className="vlm-turn-shot-cap">{shot.caption}</figcaption>}
          </figure>
        ))}
      </div>
      {zoomed && (
        <ImageLightbox
          src={`data:${zoomed.mediaType};base64,${zoomed.base64}`}
          alt={zoomed.caption ?? 'screenshot'}
          onClose={() => setZoomed(null)}
        />
      )}
    </>
  );
}
