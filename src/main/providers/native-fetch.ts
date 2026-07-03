/**
 * The runtime's native fetch (undici), typed loosely enough to satisfy the
 * `fetch` option of the OpenAI and Anthropic v4-generation SDKs.
 *
 * Why this exists: those SDKs ship a Node shim that routes ALL requests
 * through their bundled node-fetch@2. Node's 2025+ security releases broke
 * node-fetch@2's keep-alive/chunked-response handling, so under Electron 43
 * every streamed completion dies a few tokens in with
 * ERR_STREAM_PREMATURE_CLOSE ("Premature close") — on every provider and
 * every model, while the same API works from curl. Passing native fetch
 * explicitly bypasses the shim entirely; it also means SDK traffic goes
 * through the egress gate, which patches global fetch but never saw
 * node-fetch requests.
 *
 * The cast is structural: the SDKs type their `fetch` option against
 * node-fetch's signatures, which differ nominally (not behaviourally) from
 * undici's. Both accept (url, init) and resolve to a web Response.
 */
// Params are `unknown` so the function stays assignable (contravariantly)
// to both SDKs' node-fetch-typed `fetch` option without an `any`.
type SdkFetch = (url: unknown, init?: unknown) => Promise<Response>;

// Late-bound on purpose: the egress gate replaces globalThis.fetch during
// boot, and module import order must not decide whether SDK traffic is
// gated. Resolving at call time always uses the current (patched) fetch.
export const nativeFetch: SdkFetch = (url, init) =>
  globalThis.fetch(url as RequestInfo, init as RequestInit);
