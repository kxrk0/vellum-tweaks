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

/**
 * The arrival. Every star starts somewhere random across the page — some of them
 * off its edges — and flies to its place in the word.
 *
 * The stagger is what makes it read as a gathering rather than a single sheet
 * sliding into position: each particle waits its own fraction of a second, so
 * the word assembles out of a swarm instead of appearing all at once.
 */
const INTRO_MS = 1700;
const INTRO_STAGGER_MS = 520;
/** How far past the edges of the frame a star may start from. */
const INTRO_SPREAD = 0.18;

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
  /** A loose star rather than one holding a letter. Dimmed hard on paper. */
  ambient: boolean;
  /** Where it flies in from, and how long it waits before setting off. */
  introX: number;
  introY: number;
  introDelay: number;
  /** True once this star has reached its place and joined the physics. */
  landed: boolean;
}

/**
 * The halo a bright particle wears, tinted to the theme's ink.
 *
 * It used to be hard-coded white and composited with `lighter`, which is right
 * on a dark ground and wrong on paper: there, `lighter` only washes the word out,
 * so the halo was switched off and every particle collapsed to a hard 1px speck
 * — a page of grit rather than a word. Tinted, it draws as a soft blot of ink
 * instead, and paper gets its glow back under normal compositing.
 */
function buildGlowSprite(rgb: string, alpha: number): HTMLCanvasElement {
  const sprite = document.createElement('canvas');
  sprite.width = 24;
  sprite.height = 24;
  const g = sprite.getContext('2d')!;
  const grad = g.createRadialGradient(12, 12, 0, 12, 12, 12);
  grad.addColorStop(0, rgb);
  grad.addColorStop(0.42, rgb);
  grad.addColorStop(1, 'transparent');
  g.globalAlpha = alpha;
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

/** A random launch point across the frame, and a random moment to leave it. */
function introFrom(
  width: number,
  height: number,
): Pick<Particle, 'introX' | 'introY' | 'introDelay' | 'landed'> {
  return {
    introX: (Math.random() * (1 + INTRO_SPREAD * 2) - INTRO_SPREAD) * width,
    introY: (Math.random() * (1 + INTRO_SPREAD * 2) - INTRO_SPREAD) * height,
    introDelay: Math.random() * INTRO_STAGGER_MS,
    landed: false,
  };
}

/** Decelerating arrival: fast off the mark, settling into place. */
function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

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
      ambient: false,
      ...introFrom(width, height),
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
      ambient: true,
      ...introFrom(width, height),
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
    let particles: Particle[] = [];
    let dpr = 1;
    let width = 0;
    let height = 0;
    let frame = 0;
    let running = false;
    let clock = 0;
    /** Timestamp the arrival started, or null once every star has landed. */
    let introAt: number | null = null;

    // Off-canvas by default: nothing is repelled until the pointer arrives.
    const pointer = { x: -9999, y: -9999 };

    interface Ink {
      rgb: string;
      /** `lighter`, which is how light adds up on a dark ground. */
      additive: boolean;
      /** Word particles' share of full ink. */
      gain: number;
      /** Loose stars' share, separately — on paper they read as dust, not sky. */
      ambientGain: number;
      /** Extra pixels of size, because a 0.7px dark dot on cream is a speck. */
      grow: number;
      /** Halo diameter as a multiple of the particle. */
      haloScale: number;
      sprite: HTMLCanvasElement;
    }

    const readInk = (): Ink => {
      const root = getComputedStyle(document.documentElement);
      const rgb = root.getPropertyValue('--ink').trim() || '#e9e7e3';
      const additive = root.colorScheme.includes('dark');
      return {
        rgb,
        additive,
        // Light ink on dark adds up; dark ink on light does not, so the alphas
        // that were chosen against a glow need a gain when the glow is weaker.
        gain: additive ? 1 : 1.75,
        // Ambient stars on paper are the thing that read as grit. They stay,
        // much quieter, so the word still sits in a field rather than on a plate.
        ambientGain: additive ? 1 : 0.5,
        grow: additive ? 0 : 0.35,
        // Dark ink does not bloom the way light does. At the dark theme's halo
        // size and strength the bright particles on paper read as ink splats,
        // so on light the halo is smaller and much fainter — a soft stipple
        // rather than a blot.
        haloScale: additive ? 7 : 4.5,
        sprite: buildGlowSprite(rgb, additive ? 0.55 : 0.26),
      };
    };
    let ink = readInk();

    const layout = (withIntro = false): void => {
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
      // A resize rebuilds the field; it does not replay the arrival. Only the
      // first paint and the re-sample once the display face has loaded do, and
      // those are both within the first moments of the page.
      if (withIntro && !reduced.matches) introAt = performance.now();
    };

    const draw = (): void => {
      ctx.clearRect(0, 0, width, height);
      ctx.globalCompositeOperation = ink.additive ? 'lighter' : 'source-over';
      ctx.fillStyle = ink.rgb;

      const still = reduced.matches;
      clock += 0.016;

      // One reading of the clock for the whole frame, so the stars cannot
      // disagree about how far into the arrival they are. With no arrival
      // running this is Infinity, every particle is already landed, and the
      // branch below costs a comparison.
      const introMs = introAt === null ? Infinity : performance.now() - introAt;

      for (const p of particles) {
        // Home is not a fixed point: each star turns in its own small circle, so
        // the field is alive when nothing is touching it and the pointer still
        // returns every particle to where it belongs.
        //
        // The arrival flies to THIS point and not to the still centre of the
        // orbit. Flying to the centre meant that at the handoff the spring's
        // target was suddenly a few pixels away, and the whole field twitched
        // the moment it finished arriving.
        const homeX = p.baseX + Math.cos(clock * p.driftSpeed + p.phase) * p.driftR;
        const homeY = p.baseY + Math.sin(clock * p.driftSpeed * 0.9 + p.phase) * p.driftR;

        let fade = 1;

        if (!p.landed) {
          const t = easeOutCubic(Math.min(1, Math.max(0, (introMs - p.introDelay) / INTRO_MS)));
          p.x = p.introX + (homeX - p.introX) * t;
          p.y = p.introY + (homeY - p.introY) * t;
          // Velocity stays at zero through the flight. The lerp ends exactly on
          // the spring's target, so the spring takes over with nothing to
          // correct — no momentum to sail past the letter it just reached, and
          // nothing to snap back to either.
          p.vx = 0;
          p.vy = 0;
          // Fading a little ahead of the movement, so nothing pops into
          // existence at the moment it starts travelling.
          fade = Math.min(1, t * 1.6);
          // Each star hands itself over the frame IT arrives, not the frame the
          // last one does. A single flag for the whole field froze everything
          // that got there early until the slowest straggler landed, and that
          // pause was the stall.
          if (t >= 1) p.landed = true;
        } else if (!still) {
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

          p.vx = (p.vx + (homeX - p.x) * SPRING_K) * DAMPING;
          p.vy = (p.vy + (homeY - p.y) * SPRING_K) * DAMPING;
          p.x += p.vx;
          p.y += p.vy;
        }

        // One alpha for both phases. The arrival used to draw without the
        // twinkle, so every star stepped brightness at the handoff; `fade` is
        // the only thing the arrival adds, and it is 1 by the time it ends.
        const twinkle = still ? 1 : 0.78 + Math.sin(clock * 1.4 + p.phase) * 0.22;
        const gain = p.ambient ? ink.ambientGain : ink.gain;
        ctx.globalAlpha = Math.min(1, p.alpha * twinkle * gain * fade);

        const size = p.size + ink.grow;
        if (p.bright) {
          const d = size * ink.haloScale;
          ctx.drawImage(ink.sprite, p.x - d / 2, p.y - d / 2, d, d);
        }
        ctx.fillRect(p.x - size / 2, p.y - size / 2, size, size);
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

    layout(true);
    start();

    // The word is sampled from rendered glyphs, so sampling before the display
    // face has loaded traces the fallback and the field keeps that shape
    // forever. The arrival replays from here, which is also why it is allowed
    // to: this is still the first moment of the page.
    void document.fonts?.ready.then(() => {
      layout(true);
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
