/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/renderer/index.html', './src/renderer/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        'bg-base': 'var(--bg-base)',
        'bg-deep': 'var(--bg-deep)',
        'bg-chrome': 'var(--bg-chrome)',
        'bg-surface': 'var(--bg-surface)',
        'bg-elevated': 'var(--bg-elevated)',
        'border-faint': 'var(--border-faint)',
        'border-subtle': 'var(--border-subtle)',
        'border-default': 'var(--border-default)',
        'border-strong': 'var(--border-strong)',
        'text-primary': 'var(--text-primary)',
        'text-secondary': 'var(--text-secondary)',
        'text-tertiary': 'var(--text-tertiary)',
        'text-muted': 'var(--text-muted)',
        accent: 'var(--accent)',
        'accent-soft': 'var(--accent-soft)',
        'accent-deep': 'var(--accent-deep)',
        gold: 'var(--gold)',
        'gold-soft': 'var(--gold-soft)',
        'gold-deep': 'var(--gold-deep)',
        violet: 'var(--violet)',
        'violet-soft': 'var(--violet-soft)',
        success: 'var(--success)',
        warning: 'var(--warning)',
        danger: 'var(--danger)'
      },
      fontFamily: {
        display: ['var(--font-display)'],
        sans: ['var(--font-body)'],
        mono: ['var(--font-mono)']
      },
      fontSize: {
        '2xs': ['11px', { lineHeight: '1.45' }],
        xs: ['12px', { lineHeight: '1.5' }],
        sm: ['13px', { lineHeight: '1.5' }],
        base: ['14px', { lineHeight: '1.55' }],
        md: ['15px', { lineHeight: '1.5' }],
        lg: ['16px', { lineHeight: '1.45' }],
        xl: ['20px', { lineHeight: '1.35', letterSpacing: '-0.015em' }],
        '2xl': ['24px', { lineHeight: '1.25', letterSpacing: '-0.02em' }],
        '3xl': ['30px', { lineHeight: '1.15', letterSpacing: '-0.025em' }],
        '4xl': ['36px', { lineHeight: '1.1', letterSpacing: '-0.03em' }]
      },
      borderRadius: {
        sm: '6px',
        DEFAULT: '8px',
        md: '8px',
        lg: '12px',
        xl: '14px',
        '2xl': '18px'
      },
      boxShadow: {
        'glow-mauve': '0 0 24px rgba(255,255,255,0.08)',
        'glow-gold': '0 0 24px rgba(255,255,255,0.06)',
        'glow-magenta': '0 0 24px rgba(255,255,255,0.05)',
        'glow-violet': '0 0 24px rgba(255,255,255,0.05)',
        soft: '0 1px 2px rgba(0,0,0,0.3), 0 8px 24px -12px rgba(0,0,0,0.45)'
      },
      backgroundImage: {
        'gradient-primary': 'linear-gradient(135deg, #ffffff 0%, #d4d4d4 100%)',
        'gradient-hero': 'var(--gradient-hero)'
      }
    }
  },
  plugins: []
};
