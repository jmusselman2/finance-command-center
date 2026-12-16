import { useCallback, useState, type RefCallback } from 'react';

/** The element's width in whole pixels, kept up to date. Uses the fallback until it is visible. */
export function useElementWidth(fallback: number): [RefCallback<HTMLElement>, number] {
  const [width, setWidth] = useState(fallback);
  const ref = useCallback((element: HTMLElement | null) => {
    if (!element) return;
    const observer = new ResizeObserver(() => {
      // A hidden element measures 0. Keep the last real width instead.
      if (element.clientWidth > 0) setWidth(element.clientWidth);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}
