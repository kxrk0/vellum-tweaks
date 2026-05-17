import { useEffect, useState } from 'react';
import { Sparkles, ArrowRight, ExternalLink, KeyRound, Loader2 } from 'lucide-react';
import { useAccount } from '@renderer/stores/account';

const SITE_BASE = 'https://vellumtweaks.com';

interface AppMeta {
  version: string;
  hostname: string;
}

export function OnboardingScreen() {
  const openModal = useAccount((s) => s.openModal);
  const loginPhase = useAccount((s) => s.loginPhase);
  const isLaunching =
    loginPhase === 'opening' || loginPhase === 'waiting';

  const [meta, setMeta] = useState<AppMeta>({ version: '', hostname: '' });

  useEffect(() => {
    void window.api.system.getInfo().then((info) => {
      setMeta({
        version: info.appVersion,
        hostname: info.windowsVersion || ''
      });
    });
  }, []);

  const startLogin = () => {
    openModal();
    void window.api.account.startLogin();
  };

  const openExternal = (path: string) => {
    window.open(`${SITE_BASE}${path}`, '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="relative isolate flex min-h-0 flex-1 overflow-hidden">
      {/* Atmospheric backdrop */}
      <Atmosphere />

      <main className="relative z-10 flex min-h-0 w-full items-center justify-center px-8 py-10">
        <div className="vlm-stagger flex w-full max-w-[640px] flex-col items-center text-center">
          {/* Brand mark with halo */}
          <BrandMark />

          {/* Eyebrow */}
          <div
            className="mt-7 flex items-center gap-2.5 text-[10.5px] font-semibold uppercase"
            style={{
              fontFamily: 'var(--font-mono)',
              letterSpacing: '0.32em',
              color: 'var(--gold-soft)'
            }}
          >
            <span aria-hidden className="h-px w-8" style={{ background: 'rgba(255, 255, 255, 0.5)' }} />
            Hoş geldin
            <span aria-hidden className="h-px w-8" style={{ background: 'rgba(255, 255, 255, 0.5)' }} />
          </div>

          {/* Display heading */}
          <h1
            className="mt-3 font-display text-[40px] font-semibold leading-[1.05] tracking-[-0.025em] text-text-primary sm:text-[44px]"
          >
            Windows&apos;una zarif bir
            <br />
            <span className="aurora-text">yeniden ayar</span>.
          </h1>

          <p className="mt-5 max-w-[460px] text-[14.5px] leading-relaxed text-text-secondary">
            Vellum Tweaks tek bir hesabın altında çalışır — lisansını cihazına bağlar,
            profilleri senkronize tutar, her değişikliği geri alabilirsin.
          </p>

          {/* Step strip */}
          <ol className="mt-9 grid w-full grid-cols-3 gap-3">
            <Step
              n="01"
              title="Hesabınla bağlan"
              body="Tarayıcıda saniyeler içinde."
            />
            <Step
              n="02"
              title="Profili seç"
              body="Gaming, verim, gizlilik."
            />
            <Step
              n="03"
              title="Sistemini güçlendir"
              body="Tüm değişiklikler geri alınabilir."
            />
          </ol>

          {/* Primary CTA */}
          <button
            type="button"
            onClick={startLogin}
            disabled={isLaunching}
            className="vlm-cta-sweep group relative mt-9 inline-flex h-12 items-center gap-2.5 overflow-hidden rounded-2xl px-6 font-display text-[14.5px] font-semibold tracking-tight disabled:opacity-70"
            style={{
              background: '#ffffff',
              color: '#141414',
              boxShadow:
                '0 0 0 1px rgba(255,255,255,0.18), 0 14px 40px -14px rgba(255,255,255,0.32), 0 8px 24px -10px rgba(0,0,0,0.45)'
            }}
          >
            {isLaunching ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <KeyRound className="h-4 w-4" />
            )}
            <span>{isLaunching ? 'Tarayıcı bekleniyor…' : 'Hesabınla bağlan'}</span>
            {!isLaunching && (
              <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-0.5" />
            )}
          </button>

          {/* Secondary actions */}
          <div className="mt-5 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[12.5px] text-text-tertiary">
            <button
              type="button"
              onClick={() => openExternal('/signup')}
              className="inline-flex items-center gap-1.5 hover:text-text-primary"
            >
              Hesabın yok mu?
              <span className="text-text-primary underline decoration-[rgba(255, 255, 255, 0.45)] decoration-2 underline-offset-4">
                Kayıt ol
              </span>
              <ExternalLink className="h-3 w-3 opacity-70" />
            </button>
            <span aria-hidden className="text-text-muted">·</span>
            <button
              type="button"
              onClick={() => openExternal('/')}
              className="inline-flex items-center gap-1.5 hover:text-text-primary"
            >
              vellumtweaks.com
              <ExternalLink className="h-3 w-3 opacity-70" />
            </button>
          </div>

          {/* Footer chip */}
          {meta.version && (
            <div
              className="mt-12 inline-flex items-center gap-2 rounded-full border px-3 py-1 font-mono text-[10.5px] uppercase tracking-[0.16em] text-text-tertiary"
              style={{
                borderColor: 'var(--border-subtle)',
                background: 'rgba(16, 16, 16, 0.6)',
                backdropFilter: 'blur(6px)'
              }}
            >
              <Sparkles className="h-3 w-3 text-accent-soft" />
              v{meta.version}
              {meta.hostname && (
                <>
                  <span className="text-text-muted">·</span>
                  <span className="normal-case tracking-normal">{meta.hostname}</span>
                </>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

function BrandMark() {
  return (
    <div className="relative">
      {/* Neutral ambient halo — was an amber wash before; now matches the
          rest of the monochrome palette so the V is the only focal point. */}
      <div
        aria-hidden
        className="vlm-halo pointer-events-none absolute -inset-10 -z-10 rounded-full opacity-90 blur-3xl"
        style={{
          background:
            'radial-gradient(circle, rgba(255,255,255,0.10) 0%, rgba(255,255,255,0.04) 40%, transparent 70%)'
        }}
      />
      {/* Mark tile — refined charcoal slab. Soft top-light highlight + deep
          base shadow so the surface reads as matte, not glossy plastic. */}
      <div
        className="grid h-[72px] w-[72px] place-items-center rounded-[20px]"
        style={{
          background:
            'linear-gradient(155deg, #1c1c1c 0%, #0d0d0d 100%)',
          boxShadow: [
            '0 18px 40px -16px rgba(0,0,0,0.7)',
            '0 6px 14px -6px rgba(0,0,0,0.5)',
            'inset 0 0 0 1px rgba(255,255,255,0.06)',
            'inset 0 1px 0 0 rgba(255,255,255,0.08)',
            'inset 0 -10px 18px -12px rgba(0,0,0,0.6)'
          ].join(', ')
        }}
      >
        <VellumV size={36} />
      </div>
    </div>
  );
}

/**
 * The Vellum V — solid filled glyph, no orange. Rendered as a single path
 * with a top-to-bottom matte gradient so it reads as a real metal/matte
 * mark rather than a flat outline. Inner notch points down to (16, 19),
 * outer tip at (16, 27); proportions tuned for a 32-unit viewBox.
 *
 * Exposed as a separate component so the sidebar lockup, splash screen,
 * and any future placement use the exact same path/colour stack.
 */
function VellumV({ size = 32 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden
    >
      <defs>
        <linearGradient id="vellum-v-fill" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#c4c4c4" />
        </linearGradient>
      </defs>
      <path
        d="M4 5 L10 5 L16 19 L22 5 L28 5 L16 27 Z"
        fill="url(#vellum-v-fill)"
      />
    </svg>
  );
}

function Step({ n, title, body }: { n: string; title: string; body: string }) {
  return (
    <li
      className="group relative flex flex-col items-start gap-1 rounded-2xl border px-4 py-3.5 text-left transition-all duration-300 hover:-translate-y-0.5"
      style={{
        borderColor: 'var(--border-subtle)',
        background:
          'linear-gradient(180deg, rgba(26, 26, 26, 0.45) 0%, rgba(16, 16, 16, 0.85) 100%)'
      }}
    >
      <div className="flex w-full items-center gap-2">
        <span
          className="font-mono text-[11px] font-semibold tracking-[0.18em]"
          style={{ color: 'var(--gold-soft)' }}
        >
          {n}
        </span>
        <span
          aria-hidden
          className="h-px flex-1 transition-opacity duration-300 group-hover:opacity-90"
          style={{
            background:
              'linear-gradient(90deg, rgba(255, 255, 255, 0.45), rgba(255, 255, 255, 0.0))'
          }}
        />
      </div>
      <div className="mt-1 font-display text-[13.5px] font-semibold tracking-tight text-text-primary">
        {title}
      </div>
      <div className="text-[11.5px] leading-relaxed text-text-tertiary">
        {body}
      </div>
    </li>
  );
}

function Atmosphere() {
  return (
    <>
      {/* Top-left ambient orb — neutral white wash. Was an amber drift in
          earlier builds; we collapsed the welcome canvas to monochrome to
          match the rest of the app. */}
      <div
        aria-hidden
        className="vlm-orb-1 pointer-events-none absolute -left-40 -top-40 h-[520px] w-[520px] rounded-full opacity-30 blur-[120px]"
        style={{
          background:
            'radial-gradient(closest-side, rgba(255,255,255,0.10), transparent 70%)'
        }}
      />
      {/* Bottom-right counterpoint — slightly cooler than the top to
          maintain depth via tonal contrast, still neutral. */}
      <div
        aria-hidden
        className="vlm-orb-2 pointer-events-none absolute -bottom-44 -right-44 h-[480px] w-[480px] rounded-full opacity-30 blur-[120px]"
        style={{
          background:
            'radial-gradient(closest-side, rgba(255,255,255,0.06), transparent 70%)'
        }}
      />
      {/* Vignette — pulls focus to center against charcoal base */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 70% 50% at 50% 50%, transparent 30%, rgba(14,14,14,0.65) 100%)'
        }}
      />
      {/* Grain — subtle film texture */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-[0.06] mix-blend-overlay"
        style={{
          backgroundImage:
            'radial-gradient(circle at 1px 1px, rgba(255,255,255,0.6) 1px, transparent 0)',
          backgroundSize: '3px 3px'
        }}
      />
      {/* Hairline at top */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-px"
        style={{
          background:
            'linear-gradient(90deg, transparent 20%, rgba(255, 255, 255, 0.35) 50%, transparent 80%)'
        }}
      />
    </>
  );
}
