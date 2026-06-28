/** Ambient declaration for `tar` (v6 — no bundled types). */
declare module 'tar' {
  interface ExtractOptions {
    file: string;
    cwd?: string;
    strip?: number;
  }
  export function x(opts: ExtractOptions): Promise<void>;
  export function extract(opts: ExtractOptions): Promise<void>;
}
