/**
 * Join class names, dropping anything falsy.
 *
 * Five lines rather than a dependency: `clsx` earns its place in an app with
 * conditional-class logic worth naming, and this site has `cond && styles.x`.
 */
export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}
