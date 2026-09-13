import { useEffect, useState } from 'react';

/**
 * The window's inner size, tracked across resizes.
 *
 * Panels that store an absolute pixel width need this: a width that is right
 * on a maximized 1920px window crushes everything else on a restored 1350px
 * one, and nothing told them the window had changed. Updates are coalesced to
 * one per frame — a window drag fires `resize` far faster than React can
 * usefully re-render.
 */
export function useWindowSize(): { width: number; height: number } {
  const [size, setSize] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));

  useEffect(() => {
    let frame = 0;
    const read = (): void => {
      frame = 0;
      setSize((prev) =>
        prev.width === window.innerWidth && prev.height === window.innerHeight
          ? prev
          : { width: window.innerWidth, height: window.innerHeight }
      );
    };
    const onResize = (): void => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  return size;
}
