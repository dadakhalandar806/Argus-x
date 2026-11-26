"use client";
/** Small animated counter for stat displays. */
import { useEffect, useRef, useState } from "react";

export function useAnimatedNumber(value: number, duration = 550): number {
  const [display, setDisplay] = useState(value);
  const fromRef = useRef(value);
  const rafRef = useRef<number>(0);

  useEffect(() => {
    const from = fromRef.current;
    const to = value;
    if (from === to) return;
    const start = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplay(from + (to - from) * eased);
      if (p < 1) rafRef.current = requestAnimationFrame(tick);
      else fromRef.current = to;
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [value, duration]);

  return display;
}

export function AnimatedNumber({ value, decimals = 0, className }: {
  value: number; decimals?: number; className?: string;
}) {
  const display = useAnimatedNumber(value);
  return <span className={`argus-num ${className ?? ""}`}>{display.toFixed(decimals)}</span>;
}
