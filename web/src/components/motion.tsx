import { createElement, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

export function prefersReduced(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Adds `shown` once the element first scrolls into view (threshold 0.15). Shown immediately under reduced motion. */
export function useReveal<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (prefersReduced() || typeof IntersectionObserver === "undefined") {
      setShown(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShown(true);
          io.disconnect();
        }
      },
      { threshold: 0.15 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return [ref, shown] as const;
}

type Tag = "div" | "section" | "ul" | "ol" | "li" | "p" | "table";

/** Fade and 12px rise when scrolled into view. `stagger` reveals direct children 60ms apart instead. */
export function Reveal({ as = "div", stagger = false, className = "", style, children }: { as?: Tag; stagger?: boolean; className?: string; style?: CSSProperties; children: ReactNode }) {
  const [ref, shown] = useReveal<HTMLElement>();
  const cls = (stagger ? "stagger" : "rv") + (shown ? " in" : "") + (className ? " " + className : "");
  return createElement(as, { ref, className: cls, style }, children);
}
