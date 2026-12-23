import { useCallback, useLayoutEffect, useRef } from "react";

/** A function whose identity never changes but always runs the latest closure, so memoised children don't re-render. */
export function useStable<A extends unknown[], R>(callback: (...args: A) => R): (...args: A) => R {
  const latest = useRef(callback);
  useLayoutEffect(() => { latest.current = callback; });
  return useCallback((...args: A) => latest.current(...args), []);
}
