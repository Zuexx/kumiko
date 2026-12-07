import { afterEach, describe, expect, it } from "vitest";
import { revealInScroller } from "./scroll";

function box(el: HTMLElement, top: number, height: number) {
  el.getBoundingClientRect = () => ({ top, bottom: top + height, height, left: 0, right: 100, width: 100, x: 0, y: top, toJSON: () => ({}) });
}

function layout() {
  document.body.innerHTML = `<div id="frame" style="overflow:hidden"><div id="list" style="overflow-y:auto"><div id="a"></div><div id="z"></div></div></div>`;
  const frame = document.getElementById("frame")!, list = document.getElementById("list")!;
  const z = document.getElementById("z")!;
  Object.defineProperty(list, "clientHeight", { value: 100 });
  const scrolled: { el: string; top: number }[] = [];
  for (const el of [frame, list]) el.scrollTo = ((o: ScrollToOptions) => { scrolled.push({ el: el.id, top: o.top! }); }) as typeof el.scrollTo;
  box(list, 50, 100);
  return { list, z, scrolled };
}

afterEach(() => { document.body.innerHTML = ""; });

describe("revealInScroller", () => {
  it("scrolls only the nearest scrollable list, never the overflow:hidden frames around it that scrollIntoView would also move", () => {
    const { list, z, scrolled } = layout();
    list.scrollTop = 20;
    box(z, 170, 30);
    revealInScroller(z);
    expect(scrolled).toEqual([{ el: "list", top: 20 + 170 - 50 + 30 - 100 }]);
  });

  it("scrolls up when the item is above the visible part", () => {
    const { list, z, scrolled } = layout();
    list.scrollTop = 200;
    box(z, 10, 30);
    revealInScroller(z);
    expect(scrolled).toEqual([{ el: "list", top: 200 + 10 - 50 }]);
  });

  it("leaves a visible item alone, and centers when asked", () => {
    const { z, scrolled } = layout();
    box(z, 80, 30);
    revealInScroller(z);
    expect(scrolled).toEqual([]);
    revealInScroller(z, "center");
    expect(scrolled).toEqual([{ el: "list", top: 80 - 50 - (100 - 30) / 2 }]);
  });
});
