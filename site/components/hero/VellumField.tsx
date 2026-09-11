'use client';

import { useEffect, useRef } from 'react';
import s from '../../styles/components/vellum-field.module.scss';

/**
 * The word VELLUM, drawn as a field of particles that scatter under the pointer
 * and spring back.
 *
 * Canvas 2D rather than WebGL: three thousand points that only ever move and
 * fill is exactly what 2D is fast at, and a shader stack would be a dependency
 * and a compile step for one background.
 *
 * The targets come from the word itself — rendered once to an offscreen canvas
 * at the site's own display face, then sampled on a grid. Hand-placed points
 * would drift from the typography the moment either changed.
 */

/** Pixel step when sampling the rendered word. Smaller is denser and slower. */
const SAMPLE_STEP = 5;
/** Alpha above which a sampled pixel counts as ink. */
const INK_THRESHOLD = 140;
/** Hard ceiling on word particles, so a huge viewport cannot melt a laptop. */
const MAX_WORD_POINTS = 4600;
/** Ambient stars, as a fraction of the word's own count. */
const AMBIENT_RATIO = 0.85;

/** Pointer repulsion. Clamped so a particle is pushed, never launched. */
const REPEL_RADIUS = 100;
const REPEL_FORCE = 46;
/** Spring home. k is the pull, damping is what stops it ringing forever. */
const SPRING_K = 0.032;
const DAMPING = 0.9;

interface Particle {
  /** Where the particle belongs before its own drift is added. */
  baseX: number;
  baseY: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  /** 0–1, the particle's share of full ink. */
  alpha: number;
  /** Phase offset so the field twinkles and drifts out of step with itself. */
  phase: number;
  /** Radius and rate of the small circle each star wanders in on its own. */
  driftR: number;
  driftSpeed: number;
  bright: boolean;
}

function buildGlowSprite(): HTMLCanvasElement {
  const sprite = document.createElement('canvas');
  sprite.width = 24;
  sprite.height = 24;
  const g = sprite.getContext('2d')!;
  const grad = g.createRadialGradient(12, 12, 0, 12, 12, 12);
  grad.addColorStop(0, 'rgba(255,255,255,0.9)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.28)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 24, 24);
  return sprite;
}

// Newsreader italic — the editorial face the app wears on its thinking blocks,
// and the one italic actually loaded. Canvas would otherwise synthesise an
// oblique out of upright Geist, which is a slant rather than an italic and
// looks it at this size.
const DISPLAY_FACE = "italic 500 <size>px Newsreader, ui-serif, Georgia, serif";

/**
 * Pushes the word down off the exact centre of its slot.
 *
 * It is not cosmetic slack: canvas centres capitals on the em middle rather than
 * on the cap height, so a word of nothing but capitals sits about this far above
 * the middle of the box it was handed. Tuned by eye against the pills above it.
 */
const WORD_NUDGE_Y = 26;

/** The share of the canvas width the word is sized to fill. */
const WORD_FILL = 0.97;
/**
 * Ceiling on the display size. Without it a 2560-wide monitor gets a word 570px
 * tall, and the slot the layout reserves for it — which is CSS and capped —
 * would stop containing it.
 */
const MAX_FONT_SIZE = 400;

/**
 * Render the word offscreen and return the coordinates of its ink, already
 * placed in canvas space.
 */
function sampleWord(width: number, height: number, centreX: number, centreY: number): Particle[] {
  const off = document.createElement('canvas');
  const g = off.getContext('2d', { willReadFrequently: true })!;

  // Measure at a reference size and scale from the measurement rather than
  // guessing a ratio: the ratio is a property of the face, and the face here is
  // an italic serif whose advance widths are nothing like Geist's.
  g.font = DISPLAY_FACE.replace('<size>', '100');
  const referenceWidth = g.measureText('VELLUM').width;
  const fontSize = Math.min((width * WORD_FILL * 100) / referenceWidth, MAX_FONT_SIZE);
  // Back out the drawn width from the size that survived the cap, so the box is
  // the word's box and not the one it would have had uncapped.
  const drawnWidth = (referenceWidth * fontSize) / 100;

  off.width = Math.ceil(drawnWidth * 1.06);
  off.height = Math.ceil(fontSize * 1.4);

  const g2 = off.getContext('2d', { willReadFrequently: true })!;
  g2.fillStyle = '#fff';
  g2.textBaseline = 'middle';
  g2.textAlign = 'center';
  g2.font = DISPLAY_FACE.replace('<size>', String(fontSize));
  g2.fillText('VELLUM', off.width / 2, off.height / 2);

  const { data } = g2.getImageData(0, 0, off.width, off.height);
  const found: Array<[number, number]> = [];
  for (let y = 0; y < off.height; y += SAMPLE_STEP) {
    for (let x = 0; x < off.width; x += SAMPLE_STEP) {
      if (data[(y * off.width + x) * 4 + 3]! > INK_THRESHOLD) found.push([x, y]);
    }
  }

  // Thin evenly rather than truncating — cutting the tail would shave the right
  // half of the word off.
  const stride = Math.max(1, Math.ceil(found.length / MAX_WORD_POINTS));
  const points: Particle[] = [];
  const originX = centreX - off.width / 2;
  const originY = centreY - off.height / 2;

  for (let i = 0; i < found.length; i += stride) {
    const [x, y] = found[i]!;
    const bright = Math.random() < 0.09;
    points.push({
      baseX: originX + x,
      baseY: originY + y,
      x: originX + x,
      y: originY + y,
      vx: 0,
      vy: 0,
      size: bright ? 1.5 + Math.random() * 1.1 : 0.7 + Math.random() * 0.8,
      // Dimmer than it was: the word is now the size of the screen and sits
      // behind every word of the copy, so it has to stay a backdrop.
      alpha: bright ? 0.5 + Math.random() * 0.22 : 0.16 + Math.random() * 0.24,
      phase: Math.random() * Math.PI * 2,
      driftR: 0.8 + Math.random() * 1.9,
      driftSpeed: 0.25 + Math.random() * 0.45,
      bright,
    });
  }

  // Ambient stars over the whole frame, thinning outwards from its middle — not
  // from the word's, or the sky would lean to one side with it.
  const ambient = Math.round(points.length * AMBIENT_RATIO);
  for (let i = 0; i < ambient; i++) {
    const angle = Math.random() * Math.PI * 2;
    const radius = Math.sqrt(Math.random());
    const x = width / 2 + Math.cos(angle) * radius * width * 0.62;
    const y = height / 2 + Math.sin(angle) * radius * height * 0.72;
    const bright = Math.random() < 0.05;
    points.push({
      baseX: x,
      baseY: y,
      x,
      y,
      vx: 0,
      vy: 0,
      size: bright ? 1.3 + Math.random() : 0.6 + Math.random() * 0.7,
      alpha: bright ? 0.5 + Math.random() * 0.3 : 0.12 + Math.random() * 0.25,
      phase: Math.random() * Math.PI * 2,
      // Loose stars wander further than the ones holding a letter shape.
      driftR: 1.5 + Math.random() * 3.5,
      driftSpeed: 0.18 + Math.random() * 0.4,
      bright,
    });
  }

  return points;
}

export function VellumField() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const glow = buildGlowSprite();

    let particles: Particle[] = [];
    let dpr = 1;
    let width = 0;
    let height = 0;
    let frame = 0;
    let running = false;
    let clock = 0;

    // Off-canvas by default: nothing is repelled until the pointer arrives.
    const pointer = { x: -9999, y: -9999 };

    const readInk = (): { rgb: string; additive: boolean; gain: number } => {
      const root = getComputedStyle(document.documentElement);
      // `lighter` is what makes stars read as light on a dark ground. On the
      // paper theme it only blows the word out to white, so it is off there.
      const additive = root.colorScheme.includes('dark');
      return {
        rgb: root.getPropertyValue('--ink').trim() || '#e9e7e3',
        additive,
        // Without the additive pass every particle is just dark ink at its own
        // alpha, and the alphas were chosen against a glow that is not there —
        // measured on paper, the word all but disappeared.
        gain: additive ? 1 : 2.1,
      };
    };
    let ink = readInk();

    const layout = (): void => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = rect.width;
      height = rect.height;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // The word is painted into the box the layout reserved for it. Reading the
      // slot rather than picking a fraction of the height is what keeps the
      // headline and the copy under it from ever overlapping, at any viewport.
      const slot = document.querySelector('[data-vellum-word-slot]');
      const canvasRect = canvas.getBoundingClientRect();
      let centreY = height * 0.42;
      if (slot) {
        const slotRect = slot.getBoundingClientRect();
        centreY = slotRect.top - canvasRect.top + slotRect.height / 2 + WORD_NUDGE_Y;
      }
      particles = sampleWord(width, height, width / 2, centreY);
    };

    const draw = (): void => {
      ctx.clearRect(0, 0, width, height);
      ctx.globalCompositeOperation = ink.additive ? 'lighter' : 'source-over';
      ctx.fillStyle = ink.rgb;

      const still = reduced.matches;
      clock += 0.016;

      for (const p of particles) {
        if (!still) {
          const dx = p.x - pointer.x;
          const dy = p.y - pointer.y;
          const dist = Math.hypot(dx, dy);
          if (dist < REPEL_RADIUS && dist > 0.01) {
            // Linear falloff, and the force is divided by the distance only
            // through the unit vector — an inverse-square here sends anything
            // that lands under the cursor into orbit.
            const push = ((REPEL_RADIUS - dist) / REPEL_RADIUS) * REPEL_FORCE;
            p.vx += (dx / dist) * push * 0.06;
            p.vy += (dy / dist) * push * 0.06;
          }

          // Home is not a fixed point: each star turns in its own small circle,
          // so the field is alive when nothing is touching it and the pointer
          // still returns every particle to where it belongs.
          const homeX = p.baseX + Math.cos(clock * p.driftSpeed + p.phase) * p.driftR;
          const homeY = p.baseY + Math.sin(clock * p.driftSpeed * 0.9 + p.phase) * p.driftR;
          p.vx = (p.vx + (homeX - p.x) * SPRING_K) * DAMPING;
          p.vy = (p.vy + (homeY - p.y) * SPRING_K) * DAMPING;
          p.x += p.vx;
          p.y += p.vy;
        }

        const twinkle = still ? 1 : 0.78 + Math.sin(clock * 1.4 + p.phase) * 0.22;
        ctx.globalAlpha = Math.min(1, p.alpha * twinkle * ink.gain);

        if (p.bright) {
          const d = p.size * 7;
          ctx.drawImage(glow, p.x - d / 2, p.y - d / 2, d, d);
        }
        ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
      }

      ctx.globalAlpha = 1;
    };

    const tick = (): void => {
      draw();
      frame = requestAnimationFrame(tick);
    };

    const start = (): void => {
      if (running) return;
      running = true;
      // Under reduced motion the field is a still image: one paint, no loop, no
      // pointer. "Less motion" does not mean "slower motion".
      if (reduced.matches) draw();
      else frame = requestAnimationFrame(tick);
    };

    const stop = (): void => {
      if (!running) return;
      running = false;
      cancelAnimationFrame(frame);
    };

    const onPointerMove = (event: PointerEvent): void => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = event.clientX - rect.left;
      pointer.y = event.clientY - rect.top;
    };
    const onPointerLeave = (): void => {
      pointer.x = -9999;
      pointer.y = -9999;
    };

    const onResize = (): void => {
      layout();
      if (reduced.matches) draw();
    };

    const onThemeChange = (): void => {
      ink = readInk();
      if (reduced.matches) draw();
    };

    layout();
    start();

    // The word is sampled from rendered glyphs, so sampling before Geist has
    // loaded traces the fallback face and the field keeps that shape forever.
    void document.fonts?.ready.then(() => {
      layout();
      if (reduced.matches) draw();
    });

    // The loop only runs while the hero is on screen. A canvas repainting sixty
    // times a second behind four other sections is a laptop fan for nothing.
    const io = new IntersectionObserver(
      ([entry]) => (entry?.isIntersecting ? start() : stop()),
      { threshold: 0 },
    );
    io.observe(canvas);

    const onVisibility = (): void => (document.hidden ? stop() : start());
    const ro = new ResizeObserver(onResize);
    ro.observe(canvas);
    const themeObserver = new MutationObserver(onThemeChange);
    themeObserver.observe(document.documentElement, { attributeFilter: ['data-theme'] });

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerleave', onPointerLeave);
    document.addEventListener('visibilitychange', onVisibility);
    reduced.addEventListener('change', onResize);

    return () => {
      stop();
      io.disconnect();
      ro.disconnect();
      themeObserver.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerleave', onPointerLeave);
      document.removeEventListener('visibilitychange', onVisibility);
      reduced.removeEventListener('change', onResize);
    };
  }, []);

  return <canvas ref={canvasRef} className={s.canvas} aria-hidden />;
}
