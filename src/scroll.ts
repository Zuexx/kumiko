function scrollParent(el: Element): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const y = getComputedStyle(p).overflowY;
    if (y === "auto" || y === "scroll") return p;
  }
  return null;
}

export function revealInScroller(el: Element, block: "nearest" | "center" = "nearest", behavior: ScrollBehavior = "auto") {
  const scroller = scrollParent(el);
  if (!scroller) return;
  const box = scroller.getBoundingClientRect(), r = el.getBoundingClientRect();
  const top = scroller.scrollTop + r.top - box.top;
  let to: number;
  if (block === "center") to = top - (scroller.clientHeight - r.height) / 2;
  else if (r.top < box.top) to = top;
  else if (r.bottom > box.top + scroller.clientHeight) to = top + r.height - scroller.clientHeight;
  else return;
  scroller.scrollTo({ top: to, behavior });
}
