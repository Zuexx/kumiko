import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useDebounced } from "./useDebounced";
import { usePeriodic } from "./usePeriodic";
import { useUnmount } from "./useUnmount";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

let root: Root | null = null;
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { act(() => root?.unmount()); root = null; vi.useRealTimers(); });

function mount<P extends object, T>(use: (p: P) => T, first: P) {
  const seen: T[] = [];
  function Probe(p: P) { seen.push(use(p)); return null; }
  root = createRoot(document.createElement("div"));
  const render = (p: P) => act(() => root!.render(createElement(Probe, p)));
  render(first);
  return { last: () => seen[seen.length - 1], render };
}

describe("useDebounced", () => {
  it("值停住 ms 之後才跟上，第一次也要等", () => {
    const h = mount(({ v }: { v: string | null }) => useDebounced(v, 300), { v: "a" });
    expect(h.last()).toBeUndefined();
    act(() => vi.advanceTimersByTime(300));
    expect(h.last()).toBe("a");
  });

  it("一直改就一直等，只跟上最後一個值", () => {
    const h = mount(({ v }: { v: string | null }) => useDebounced(v, 300), { v: "a" });
    act(() => vi.advanceTimersByTime(300));
    h.render({ v: "ab" });
    act(() => vi.advanceTimersByTime(200));
    h.render({ v: "abc" });
    act(() => vi.advanceTimersByTime(200));
    expect(h.last()).toBe("a");
    act(() => vi.advanceTimersByTime(100));
    expect(h.last()).toBe("abc");
  });
});

describe("usePeriodic", () => {
  it("先等 first 跑一次，之後每 every 跑一次；卸載後停止", () => {
    const run = vi.fn();
    mount(() => usePeriodic(run, 50, 100), {});
    act(() => vi.advanceTimersByTime(49));
    expect(run).toHaveBeenCalledTimes(0);
    act(() => vi.advanceTimersByTime(1));
    expect(run).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(100));
    expect(run).toHaveBeenCalledTimes(2);
    act(() => root?.unmount());
    root = null;
    act(() => vi.advanceTimersByTime(500));
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("用的是最新一次 render 的函式", () => {
    const seen: string[] = [];
    const h = mount(({ tag }: { tag: string }) => usePeriodic(() => seen.push(tag), 10, 1000), { tag: "舊" });
    h.render({ tag: "新" });
    act(() => vi.advanceTimersByTime(10));
    expect(seen).toEqual(["新"]);
  });
});

describe("useUnmount", () => {
  it("只在卸載時跑，用最新一次 render 的函式", () => {
    const seen: string[] = [];
    const h = mount(({ tag }: { tag: string }) => useUnmount(() => seen.push(tag)), { tag: "一" });
    h.render({ tag: "二" });
    expect(seen).toEqual([]);
    act(() => root?.unmount());
    root = null;
    expect(seen).toEqual(["二"]);
  });
});
