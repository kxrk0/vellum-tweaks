/**
 * Minimal ANSI SGR parser — turns colourised terminal output (vitest, tsc,
 * npm, cargo, …) into styled spans instead of raw escape-code soup. No
 * dependency: the grammar we care about is tiny (SGR only). Non-SGR escape
 * sequences (cursor movement, OSC titles, erase-line) are stripped.
 *
 * Colour mapping is tuned for the charcoal surface: the 16 base colours are
 * softened so a wall of red errors reads as accent, not alarm paint. 256-
 * colour and truecolor sequences pass through with computed values.
 */

export interface AnsiSpan {
  text: string;
  color?: string;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
}

const BASE_COLORS: Record<number, string> = {
  30: '#7a7a7a', 31: '#ee7b7b', 32: '#5fd39a', 33: '#f0c674',
  34: '#7aa2f7', 35: '#c792ea', 36: '#6cc7d9', 37: '#d4d4d4',
  90: '#9a9a9a', 91: '#f28b8b', 92: '#7fe3b0', 93: '#f7d98c',
  94: '#93b4f9', 95: '#d7a8f0', 96: '#8fd8e6', 97: '#ffffff',
};

/** xterm 256-colour palette → css. 0-15 map onto the softened base set. */
function color256(n: number): string {
  if (n < 8) return BASE_COLORS[30 + n]!;
  if (n < 16) return BASE_COLORS[90 + (n - 8)]!;
  if (n < 232) {
    const idx = n - 16;
    const steps = [0, 95, 135, 175, 215, 255];
    const r = steps[Math.floor(idx / 36) % 6]!;
    const g = steps[Math.floor(idx / 6) % 6]!;
    const b = steps[idx % 6]!;
    return `rgb(${r},${g},${b})`;
  }
  const grey = 8 + (n - 232) * 10;
  return `rgb(${grey},${grey},${grey})`;
}

interface SgrState {
  color?: string;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
}

function applySgr(state: SgrState, params: number[]): SgrState {
  const next = { ...state };
  for (let i = 0; i < params.length; i++) {
    const p = params[i]!;
    if (p === 0) return {};
    else if (p === 1) next.bold = true;
    else if (p === 2) next.dim = true;
    else if (p === 3) next.italic = true;
    else if (p === 4) next.underline = true;
    else if (p === 22) { delete next.bold; delete next.dim; }
    else if (p === 23) delete next.italic;
    else if (p === 24) delete next.underline;
    else if (p === 39) delete next.color;
    else if (BASE_COLORS[p]) next.color = BASE_COLORS[p];
    else if (p === 38) {
      const mode = params[i + 1];
      if (mode === 5 && params[i + 2] !== undefined) {
        next.color = color256(params[i + 2]!);
        i += 2;
      } else if (mode === 2 && params[i + 4] !== undefined) {
        next.color = `rgb(${params[i + 2]},${params[i + 3]},${params[i + 4]})`;
        i += 4;
      }
    } else if (p === 48) {
      // Background colour — parsed to keep param alignment, then dropped
      // (bg washes fight the charcoal surface).
      const mode = params[i + 1];
      if (mode === 5) i += 2;
      else if (mode === 2) i += 4;
    }
    // Everything else (blink, reverse, bg 40-47/100-107, …) is ignored.
  }
  return next;
}

/** True when the text carries at least one ANSI escape — cheap pre-check so
 *  plain output skips parsing entirely. */
export function hasAnsi(text: string): boolean {
  return text.includes('\u001b[');
}

// CSI ... final-byte, plus OSC sequences terminated by BEL or ST.
const ANSI_TOKEN_RE = /\u001b\[([0-9;]*)([A-Za-z])|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;

/** Parse text into styled spans. Non-SGR sequences are stripped. */
export function parseAnsi(text: string): AnsiSpan[] {
  const spans: AnsiSpan[] = [];
  let state: SgrState = {};
  let last = 0;

  const push = (chunk: string): void => {
    if (!chunk) return;
    const prev = spans[spans.length - 1];
    const style: SgrState = state;
    if (
      prev &&
      prev.color === style.color &&
      prev.bold === style.bold &&
      prev.dim === style.dim &&
      prev.italic === style.italic &&
      prev.underline === style.underline
    ) {
      prev.text += chunk;
      return;
    }
    spans.push({ text: chunk, ...style });
  };

  ANSI_TOKEN_RE.lastIndex = 0;
  for (let m = ANSI_TOKEN_RE.exec(text); m; m = ANSI_TOKEN_RE.exec(text)) {
    push(text.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[2] === 'm') {
      const params = (m[1] ?? '').split(';').map((s) => (s === '' ? 0 : Number(s)));
      state = applySgr(state, params);
    }
    // Any other final byte (cursor moves, erase) or an OSC sequence: strip.
  }
  push(text.slice(last));
  return spans;
}

/** Plain-text projection — same stripping rules as parseAnsi. */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_TOKEN_RE, '');
}
