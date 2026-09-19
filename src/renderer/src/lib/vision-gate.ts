/**
 * The composer's image guard.
 *
 * The rule itself lives in `@shared/vision` because main asks the same
 * question before it sends — two copies drifted once already, and the second
 * one was missing entirely on the path that mattered.
 */
export { isVisionCapable, visionRefusal } from '@shared/vision';
