/**
 * The runtime's native fetch (undici), passed explicitly to every SDK client.
 *
 * History: the v4-generation OpenAI/Anthropic SDKs routed Node traffic
 * through their bundled node-fetch@2, whose keep-alive/chunked handling
 * broke under Electron 43's Node — every streamed completion died a few
 * tokens in with ERR_STREAM_PREMATURE_CLOSE ("Premature close"). The SDKs
 * are now on v6 / 0.110 (native fetch by default, shim gone from the tree),
 * but this wrapper stays for one load-bearing reason: it late-binds
 * globalThis.fetch at call time, so SDK traffic always flows through the
 * privacy egress gate (which patches global fetch at boot) regardless of
 * SDK internals or import order.
 */
// Params are `unknown` so the function stays assignable (contravariantly)
// to the SDKs' `fetch` option types without an `any`.
type SdkFetch = (url: unknown, init?: unknown) => Promise<Response>;

export const nativeFetch: SdkFetch = (url, init) =>
  globalThis.fetch(url as RequestInfo, init as RequestInit);
