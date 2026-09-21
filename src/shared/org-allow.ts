/**
 * What an org policy's allowlists mean, in one place.
 *
 * `allowedProviders` and `allowedModels` are "empty means everything", which
 * is the kind of rule that gets re-spelled slightly differently every time
 * somebody needs it. `OrgPolicyLoader` had it twice (once per field) and the
 * renderer was about to have it a third time to grey out a picker row — and a
 * second copy under a different spelling is exactly what `ipc-discipline`
 * looks for in this repo.
 *
 * It lives in `shared/` because both sides ask it about the same file: main
 * to REFUSE the call (org/model-gate.ts), the renderer to say so on the row
 * before anyone clicks it.
 */
export function allowedByList(list: readonly string[] | undefined, value: string): boolean {
  return !list || list.length === 0 || list.includes(value);
}
