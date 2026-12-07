import { useEffect } from "react";
import { revealInScroller } from "../scroll";

export function useScrollIntoView(selector: string, key: unknown) {
  useEffect(() => {
    const el = document.querySelector(selector);
    if (el) revealInScroller(el);
  }, [selector, key]);
}
