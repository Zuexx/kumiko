import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useStableCallback } from "./useStableCallback";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

let root: Root | null = null;
afterEach(() => { act(() => root?.unmount()); root = null; });

describe("useStableCallback", () => {
  it("函式本身不變，呼叫時用的是最新一次 render 的值", () => {
    const seen: (() => number)[] = [];
    function Probe({ n }: { n: number }) { seen.push(useStableCallback(() => n)); return null; }
    root = createRoot(document.createElement("div"));
    act(() => root!.render(createElement(Probe, { n: 1 })));
    act(() => root!.render(createElement(Probe, { n: 2 })));
    expect(seen[0]).toBe(seen[seen.length - 1]);
    expect(seen[0]()).toBe(2);
  });
});
