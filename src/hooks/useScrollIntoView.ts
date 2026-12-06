import { useEffect } from "react";

export function useScrollIntoView(selector: string, key: unknown) {
  useEffect(() => {
    document.querySelector(selector)?.scrollIntoView({ block: "nearest" });
  }, [selector, key]);
}
