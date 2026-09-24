import type { Ink } from './ink';

/**
 * A meteor as both skies draw it: a head, and a trail that thins and fades
 * back along the way it came.
 *
 * The trail is a filled wedge, not a stroked line — a stroke is one width from
 * end to end, and a meteor's light is widest at the head and gone at the tail.
 */
export function drawMeteor(
  ctx: CanvasRenderingContext2D,
  ink: Ink,
  meteor: {
    x: number;
    y: number;
    /** Unit vector of travel. */
    dx: number;
    dy: number;
    /** Trail length in px. */
    length: number;
    /** Width of the head, in px. */
    width: number;
    alpha: number;
  }
): void {
  const { x, y, dx, dy, length, width, alpha } = meteor;
  if (alpha < 0.01 || length < 1) return;
  const tailX = x - dx * length;
  const tailY = y - dy * length;
  // The perpendicular, for the wedge's two head corners.
  const px = -dy * (width / 2);
  const py = dx * (width / 2);

  const trail = ctx.createLinearGradient(x, y, tailX, tailY);
  trail.addColorStop(0, `rgba(${ink.triple},${Math.min(1, alpha)})`);
  trail.addColorStop(0.25, `rgba(${ink.triple},${Math.min(1, alpha * 0.42)})`);
  trail.addColorStop(1, `rgba(${ink.triple},0)`);

  ctx.globalAlpha = 1;
  ctx.fillStyle = trail;
  ctx.beginPath();
  ctx.moveTo(x + px, y + py);
  ctx.lineTo(tailX, tailY);
  ctx.lineTo(x - px, y - py);
  ctx.closePath();
  ctx.fill();

  ctx.globalAlpha = Math.min(1, alpha);
  const halo = width * 11;
  ctx.drawImage(ink.halo, x - halo / 2, y - halo / 2, halo, halo);
  ctx.fillStyle = ink.fill;
  ctx.beginPath();
  ctx.arc(x, y, width * 0.62, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
}
