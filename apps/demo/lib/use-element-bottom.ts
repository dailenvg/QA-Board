import { useCallback, useState } from "react";

/**
 * Where an element ends from the top of the viewport, in whole px, kept current as it or the
 * window resizes. Zero until the first measurement. Attach the returned ref.
 */
export function useElementBottom<T extends HTMLElement>(): [
  (node: T | null) => () => void,
  number,
] {
  const [bottom, setBottom] = useState(0);
  const ref = useCallback((node: T | null) => {
    if (!node) return () => {};
    const measure = () => setBottom(Math.ceil(node.getBoundingClientRect().bottom));
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  return [ref, bottom];
}
