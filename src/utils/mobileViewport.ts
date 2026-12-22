import { useEffect, useState } from 'react';

/**
 * Tracks whether the viewport matches a mobile max-width breakpoint so heavy
 * mobile vs. desktop trees do not both stay mounted and re-render on keystrokes.
 */
export function useIsMobile(maxWidth = 768): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia(`(max-width: ${maxWidth}px)`).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia(`(max-width: ${maxWidth}px)`);
    const update = () => setIsMobile(mq.matches);
    update();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', update);
      return () => mq.removeEventListener('change', update);
    }
    mq.addListener(update);
    return () => mq.removeListener(update);
  }, [maxWidth]);

  return isMobile;
}

/**
 * Keeps CSS `--calcy-keyboard-offset` synchronized with `visualViewport` via rAF
 * without triggering React component re-renders on scroll/resize ticks.
 */
export function useKeyboardViewportOffsetVar(): void {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const vv = window.visualViewport;
    if (!vv) return;

    let rafId = 0;
    let lastOffset = -1;

    const applyOffset = () => {
      rafId = 0;
      const diff = window.innerHeight - vv.height;
      const offsetBottom = Math.max(0, Math.round(window.innerHeight - (vv.height + vv.offsetTop)));
      const next = diff > 80 ? offsetBottom : 0;
      if (lastOffset !== -1 && Math.abs(next - lastOffset) < 4) {
        return;
      }
      lastOffset = next;
      document.documentElement.style.setProperty('--calcy-keyboard-offset', `${next}px`);
    };

    const scheduleUpdate = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(applyOffset);
    };

    scheduleUpdate();
    vv.addEventListener('resize', scheduleUpdate);
    vv.addEventListener('scroll', scheduleUpdate, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      vv.removeEventListener('resize', scheduleUpdate);
      vv.removeEventListener('scroll', scheduleUpdate);
    };
  }, []);
}
