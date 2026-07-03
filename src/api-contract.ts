/**
 * Compile-time drift guard between the preload bridge and the renderer's
 * hand-written API interface.
 *
 * `src/preload/index.ts` exposes `window.api` and exports its concrete type as
 * `VellumCodeApi = typeof api`. The renderer never imports that (it would drag
 * Node-context code into the bundle); instead it re-declares the shape by hand
 * in `src/renderer/src/lib/host.ts`. The two drift silently — add a method to
 * the preload, forget the interface (or vice versa), and `tsc` on either side
 * stays green while the call breaks at runtime.
 *
 * This file is compiled only by `tsconfig.contract.json` (npm run
 * check:contract), which is the one place both sides are in scope. The
 * assertions below fail the build the moment the shapes diverge.
 */
import type { VellumCodeApi as PreloadApi } from './preload/index';
import type { VellumCodeApi as HostApi } from './renderer/src/lib/host';

type Assert<T extends true> = T;

// The renderer must not promise a method the preload doesn't implement —
// that's the drift that breaks at runtime (call resolves to undefined).
type _HostIsSubsetOfPreload = Assert<HostApi extends PreloadApi ? true : false>;

// And the preload shouldn't gain surface the renderer can't reach — a forgotten
// host.ts mirror means a shipped capability no UI can call.
type _PreloadIsSubsetOfHost = Assert<PreloadApi extends HostApi ? true : false>;

export type ContractHolds = _HostIsSubsetOfPreload & _PreloadIsSubsetOfHost;
