import { useEffect } from 'react';
import { toast } from '@/lib/toast';
import { claudeMdReloadLine } from '@/lib/claudemd-summary';
import { architectureReloadLine } from '@/lib/architecture-summary';

/**
 * Two broadcasts main was paying to produce, into a room with no listener.
 *
 * `claudemd.onChanged` carries the WHOLE resolved cascade — every fragment's
 * body — across the process boundary on every save of a `CLAUDE.md` or
 * `AGENTS.md` anywhere in the chain. `dna.onChanged` carries the rescanned
 * workspace fingerprint. Neither had a subscriber, so both were work done and
 * thrown away, and `/dna-run`'s own message — "broadcast will land when done"
 * — was a promise about something that could not happen.
 *
 * A toast is the honest size for both: the agent has already picked the change
 * up (main reloads the cascade before the next turn is built), so there is
 * nothing for the user to DO. What was missing is being told it happened, at
 * the moment a file they just edited starts counting. `/instructions` is where
 * the detail lives.
 */
export function WorkspaceSignalsListener() {
  useEffect(() => {
    const offClaudeMd = window.api.claudemd.onChanged((loaded) => {
      toast.info(claudeMdReloadLine(loaded));
    });
    const offDna = window.api.dna.onChanged((dna) => {
      toast.info(
        `Project DNA rescanned — ${dna.naming.files} file names, ${dna.tests.framework} tests.`
      );
    });
    // The only channel that can say a typo in architecture.yaml has switched
    // every rule off. It broadcast into an empty room until now.
    const offArch = window.api.architecture.onChanged(({ config, error }) => {
      const line = architectureReloadLine(config, error);
      if (error) toast.error(line);
      else toast.info(line);
    });
    return () => {
      offClaudeMd();
      offDna();
      offArch();
    };
  }, []);

  return null;
}
