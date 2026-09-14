import { useState } from 'react';
import { ImageLightbox } from './ImageLightbox';

export interface ShotRef {
  mediaType: string;
  base64: string;
  caption?: string;
  /** The full-resolution PNG on disk. The tile shows the model's downscaled
   *  copy; opening one shows this. */
  path?: string;
}

/**
 * TurnShotsCard — what the agent looked at, in the order it looked.
 *
 * This replaced BEFORE / AFTER, which took the first and last image of a turn
 * and labelled them as two states of one page — a claim the data cannot
 * support, and wrong in the ordinary case where a design turn shoots desktop
 * at 1280 and mobile at 390.
 *
 * The first version of THIS card then had its own problem (user screenshot
 * 2026-09-13): tiles sized themselves to each image, so a row of portrait and
 * landscape captures came out ragged with gutters of three different widths,
 * and under every one sat a truncated `file:///C:/Users/…/sessions/…` — a path
 * nobody can read, click, or act on, repeated six times. Now the tiles are one
 * grid at one aspect ratio, the path is gone, and what a capture IS shows on
 * hover and in the lightbox. Clicking opens the ORIGINAL PNG, not the 1200px
 * JPEG the model was budgeted.
 */
export function TurnShotsCard({ shots }: { shots: ShotRef[] }) {
  const [zoomed, setZoomed] = useState<ShotRef | null>(null);
  /** The original, once main has handed it over. Null until then, so the
   *  lightbox opens instantly on the inline copy and sharpens when the PNG
   *  lands — a 4K capture is megabytes and must not gate the click. */
  const [full, setFull] = useState<string | null>(null);

  const open = (shot: ShotRef): void => {
    setZoomed(shot);
    setFull(null);
    if (!shot.path) return;
    void window.api.screenshot
      ?.read(shot.path)
      .then((dataUrl) => { if (dataUrl) setFull(dataUrl); })
      .catch(() => undefined);
  };

  if (shots.length === 0) return null;

  return (
    <>
      <div className="vlm-turn-shots vlm-turn-receipt">
        {shots.map((shot, i) => (
          <button
            key={i}
            type="button"
            className="vlm-turn-shot"
            onClick={() => open(shot)}
            title={shot.caption}
            aria-label={shot.caption ?? `screenshot ${i + 1}`}
          >
            <img
              src={`data:${shot.mediaType};base64,${shot.base64}`}
              alt={shot.caption ?? ''}
              className="vlm-turn-shot-img"
              loading="lazy"
            />
          </button>
        ))}
      </div>
      {zoomed && (
        <ImageLightbox
          src={full ?? `data:${zoomed.mediaType};base64,${zoomed.base64}`}
          alt={zoomed.caption ?? 'screenshot'}
          onClose={() => { setZoomed(null); setFull(null); }}
        />
      )}
    </>
  );
}
