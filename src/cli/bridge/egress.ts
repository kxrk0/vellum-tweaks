import { loadMain } from './main-modules';

/**
 * Local-only mode, on the hosts that let every request out anyway.
 *
 * `PrivacySettings.localOnly` is a toggle in Settings labelled "Local-only
 * mode", and an org policy can FORCE it (`forceLocalOnly`). Two things carry
 * it: `PrivacyManager.shouldBlock`, which decides, and `installEgressGate`,
 * which is the only thing that ASKS — it patches `globalThis.fetch` plus
 * node's `http`/`https` request/get so a call to a non-allowlisted host throws
 * `LocalOnlyError`.
 *
 * `main/index.ts` installs it. `src/cli` named neither the module nor the
 * function, so both CLI paths built a real PrivacyManager, applied the org
 * policy to it since 2026-09-22, redacted every outbound prompt with it — and
 * then sent that prompt to `api.anthropic.com` with the setting reading ON.
 * `vellum serve` is the network-reachable one. The tenth instance of the same
 * optional-dep asymmetry, after `fileStateTracker`, `skillLoader`, `privacy`,
 * `sessions`, `secrets`, `hooks`, `orgPolicy`, `lsp` and
 * `architectureValidator`.
 *
 * Nothing electron-specific was ever in the way: the gate patches Node's own
 * entry points, and `providers/native-fetch.ts` late-binds `globalThis.fetch`
 * at call time precisely so SDK traffic flows through it whatever the import
 * order.
 *
 * The MANIFEST half comes with it, because half a gate is worse than none. A
 * repository commits `.vellum/env.yaml` with `allowedHosts`, and `vellum init`
 * scaffolds that file with a comment explaining the key — while nothing in
 * `src/cli` ever read it. Installing the gate without it would take a working
 * setup and break it: the project's own allowlist would be the one list that
 * did not count.
 */

/** What the gate and the manifest ask of a PrivacyManager. */
export interface EgressPrivacy {
  shouldBlock(host: string): boolean;
  setManifestHosts(hosts: string[]): void;
}

export interface CliEgress {
  /**
   * Re-read the workspace's committed allowlist. `/workspace` moves the root,
   * and the hosts a project permits are a property of that project — the gap
   * the rules, the hooks, the CLAUDE.md cascade and the skills each had.
   */
  rebind(root: string | null): Promise<void>;
}

/**
 * Read a workspace's committed host allowlist into the manager.
 *
 * `null` clears it rather than leaving the last project's hosts standing,
 * which is the whole reason this is a rebind and not a one-time read.
 */
async function applyManifestHosts(
  privacy: EgressPrivacy,
  root: string | null,
  load: typeof loadMain
): Promise<void> {
  if (!root) {
    privacy.setManifestHosts([]);
    return;
  }
  try {
    const mod = await load('env-manifest/loader.ts');
    const manifest = await mod.loadEnvManifest(root);
    privacy.setManifestHosts(manifest.allowedHosts);
  } catch {
    // The loader already treats a missing or malformed file as an empty
    // manifest, so reaching here means the module itself could not load.
    // An empty allowlist is the safe reading: it blocks more, never less.
    privacy.setManifestHosts([]);
  }
}

export async function installCliEgress(
  privacy: EgressPrivacy,
  workspaceRoot: string | null,
  load: typeof loadMain = loadMain
): Promise<CliEgress> {
  try {
    const mod = await load('privacy/egress-gate.ts');
    mod.installEgressGate(privacy);
  } catch {
    // Nothing to fall back to, and nothing to say to a user who has not
    // turned local-only on — `shouldBlock` answers false and the gate is
    // inert either way. A machine that HAS turned it on finds out from the
    // requests that succeed, which is the state this whole file is about;
    // the module is statically imported, so this is unreachable short of a
    // broken build.
  }
  await applyManifestHosts(privacy, workspaceRoot, load);
  return { rebind: (root) => applyManifestHosts(privacy, root, load) };
}
