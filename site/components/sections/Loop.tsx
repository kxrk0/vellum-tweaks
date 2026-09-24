import { Leaf } from '../leaf/Leaf';
import { LoopFigure } from './LoopFigure';
import { LOOP } from '../../content/sections';

/**
 * The first leaf: what the agent does, in the order it does it.
 *
 * The hero charts particular turns; this is the figure every turn traces —
 * four stars in a closed square, lettered in the order they are walked. It is
 * set as a plate, across the margin, because the figure is what the leaf is
 * about.
 */
export function Loop() {
  return (
    <Leaf
      id="loop"
      folio="i"
      flush
      dropcap
      title={LOOP.title}
      lede={LOOP.line}
      gloss="Read, change, verify, report — and the transcript keeps all four."
      plate={<LoopFigure />}
    />
  );
}
