import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useTimeout } from "./useTimeout";
import { useFollowHead } from "./useFollowHead";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

let root: Root | null = null;
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { act(() => root?.unmount()); root = null; vi.useRealTimers(); });

function mount<T>(use: () => T) {
  const seen: T[] = [];
  function Probe() { seen.push(use()); return null; }
  root = createRoot(document.createElement("div"));
  act(() => root!.render(createElement(Probe)));
  return () => seen[seen.length - 1];
}

describe("useTimeout", () => {
  it("再 start 一次會取消前一個", () => {
    const t = mount(useTimeout);
    const fired: string[] = [];
    t().start(() => fired.push("一"), 300);
    vi.advanceTimersByTime(200);
    t().start(() => fired.push("二"), 300);
    vi.advanceTimersByTime(300);
    expect(fired).toEqual(["二"]);
  });

  it("stop 之後不會觸發", () => {
    const t = mount(useTimeout);
    const fired: string[] = [];
    t().start(() => fired.push("一"), 300);
    t().stop();
    vi.advanceTimersByTime(1000);
    expect(fired).toEqual([]);
  });

  it("卸載時取消", () => {
    const t = mount(useTimeout);
    const fired: string[] = [];
    t().start(() => fired.push("一"), 300);
    act(() => root!.unmount());
    root = null;
    vi.advanceTimersByTime(1000);
    expect(fired).toEqual([]);
  });
});

describe("useFollowHead", () => {
  function harness() {
    const picked: string[] = [];
    let follow: (h: string) => void = () => {};
    function Probe({ head }: { head: string | null }) {
      follow = useFollowHead(head, (h) => picked.push(h));
      return null;
    }
    root = createRoot(document.createElement("div"));
    const render = (head: string | null) => act(() => root!.render(createElement(Probe, { head })));
    return { picked, follow: (h: string) => follow(h), render };
  }

  it("沒有要跟的時候，HEAD 變了也不選", () => {
    const h = harness();
    h.render("a");
    h.render("b");
    expect(h.picked).toEqual([]);
  });

  it("HEAD 從記下的那個換成別的才選一次", () => {
    const h = harness();
    h.render("a");
    h.follow("a");
    h.render("a");
    expect(h.picked).toEqual([]);
    h.render("b");
    h.render("c");
    expect(h.picked).toEqual(["b"]);
  });
});
