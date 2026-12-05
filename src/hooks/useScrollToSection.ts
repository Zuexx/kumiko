import { useEffect, useEffectEvent, type RefObject } from "react";

export function useScrollToSection<K extends string>(body: RefObject<HTMLElement | null>, sectionEl: (id: K) => HTMLElement | null | undefined, section: K | undefined) {
  const scroll = useEffectEvent((id: K) => {
    const el = body.current, sec = sectionEl(id);
    if (el && sec) el.scrollTop = sec.offsetTop - el.offsetTop - 10;
  });
  useEffect(() => { if (section) scroll(section); }, [section]);
}
