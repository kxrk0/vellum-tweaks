import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Resolve content paths relative to this config file's location, not
// the cwd of whatever process loaded it. Vite's PostCSS pipeline runs
// from the parent OptimizeToday directory, which means relative
// './src/**/*.{ts,tsx}' was being resolved against the wrong root and
// no source files were ever scanned — leaving Tailwind to emit only
// its base preflight + a handful of zero-class utilities.
const here = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('tailwindcss').Config} */
export default {
  content: [
    path.join(here, 'src/renderer/index.html'),
    path.join(here, 'src/renderer/src/**/*.{ts,tsx}')
  ],
  darkMode: 'class',
  theme: {
    extend: {
      // App-wide softer corners — every rounded-* utility steps up so the
      // whole UI reads modern/round, matching the composer. `full` stays for
      // pills/circles.
      borderRadius: {
        sm: '0.3125rem',  // 5px
        DEFAULT: '0.5rem',// 8px
        md: '0.625rem',   // 10px
        lg: '0.875rem',   // 14px
        xl: '1.125rem',   // 18px
        '2xl': '1.5rem',  // 24px
        '3xl': '2rem',    // 32px
      },
      fontFamily: {
        sans: ['"Geist Variable"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        display: ['"Geist Variable"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"Geist Mono Variable"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
        // Editorial italic for reasoning blocks — adds a literary register
        // that the workmanlike Geist body can't reach on its own.
        editorial: ['"Newsreader Variable"', 'Georgia', 'serif']
      },
      colors: {
        // Resolved through CSS variables (RGB channel form) so Tailwind
        // utilities re-theme with the [data-theme] blocks in globals.css and
        // keep their opacity modifiers (bg-surface/40, text-danger/80, …).
        bg: {
          base: 'rgb(var(--bg-base-rgb) / <alpha-value>)',
          surface: 'rgb(var(--bg-surface-rgb) / <alpha-value>)',
          elevated: 'rgb(var(--bg-elevated-rgb) / <alpha-value>)',
          overlay: 'rgb(var(--bg-overlay-rgb) / <alpha-value>)'
        },
        border: {
          faint: 'rgb(var(--border-faint-rgb) / <alpha-value>)',
          DEFAULT: 'rgb(var(--border-default-rgb) / <alpha-value>)',
          strong: 'rgb(var(--border-strong-rgb) / <alpha-value>)'
        },
        text: {
          primary: 'rgb(var(--text-primary-rgb) / <alpha-value>)',
          secondary: 'rgb(var(--text-secondary-rgb) / <alpha-value>)',
          tertiary: 'rgb(var(--text-tertiary-rgb) / <alpha-value>)',
          muted: 'rgb(var(--text-muted-rgb) / <alpha-value>)'
        },
        success: 'rgb(var(--success-rgb) / <alpha-value>)',
        warning: 'rgb(var(--warning-rgb) / <alpha-value>)',
        danger: 'rgb(var(--danger-rgb) / <alpha-value>)'
      },
      keyframes: {
        'caret-pulse': {
          '0%, 100%': { opacity: '0.4' },
          '50%': { opacity: '1' }
        },
        'rail-pulse': {
          '0%, 100%': { boxShadow: '0 0 0 4px rgba(255,255,255,0.06), 0 0 14px rgba(255,255,255,0.4)' },
          '50%': { boxShadow: '0 0 0 6px rgba(255,255,255,0.1), 0 0 22px rgba(255,255,255,0.55)' }
        },
        'shimmer': {
          '0%': { backgroundPosition: '-200% 0' },
          '100%': { backgroundPosition: '200% 0' }
        },
        'thinking-dot': {
          '0%, 60%, 100%': { transform: 'translateY(0)', opacity: '0.4' },
          '30%': { transform: 'translateY(-3px)', opacity: '1' }
        },
        'rise': {
          from: { opacity: '0', transform: 'translateY(8px)' },
          to: { opacity: '1', transform: 'translateY(0)' }
        }
      },
      animation: {
        'caret-pulse': 'caret-pulse 1.2s cubic-bezier(0.22, 1, 0.36, 1) infinite',
        'rail-pulse': 'rail-pulse 2.4s cubic-bezier(0.22, 1, 0.36, 1) infinite',
        'shimmer': 'shimmer 1.6s linear infinite',
        'thinking-dot-1': 'thinking-dot 1.4s cubic-bezier(0.22, 1, 0.36, 1) infinite',
        'thinking-dot-2': 'thinking-dot 1.4s cubic-bezier(0.22, 1, 0.36, 1) 0.2s infinite',
        'thinking-dot-3': 'thinking-dot 1.4s cubic-bezier(0.22, 1, 0.36, 1) 0.4s infinite',
        'rise': 'rise 320ms cubic-bezier(0.22, 1, 0.36, 1) both'
      }
    }
  },
  plugins: []
};
