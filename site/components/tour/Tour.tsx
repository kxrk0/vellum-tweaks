import { Leaf } from '../leaf/Leaf';
import { ToolFlow } from './ToolFlow';

/**
 * The product, shown rather than described: one turn from the running app,
 * call by call, and only that. The window around it is left out on purpose —
 * what the reader should see is what the agent did, in the order it did it.
 */
export function Tour() {
  return (
    <Leaf
      id="features"
      folio="ii"
      title="One turn, call by call."
      lede="Nothing runs out of sight. Every read, write and command is a line in the transcript, and every line opens."
      gloss="Fig. 2. A turn from the running app, as its transcript writes it, one call at a time."
      plate={<ToolFlow />}
    />
  );
}
