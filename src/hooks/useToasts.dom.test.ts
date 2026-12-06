import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TOAST_MS, useToasts } from "./useToasts";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

let root: Root | null = null;
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { act(() => root?.unmount()); root = null; vi.useRealTimers(); });

function mount() {
  const seen: ReturnType<typeof useToasts>[] = [];
  function Probe() { seen.push(useToasts()); return null; }
  root = createRoot(document.createElement("div"));
  act(() => root!.render(createElement(Probe)));
  return () => seen[seen.length - 1];
}

const texts = (t: ReturnType<typeof mount>) => t().toasts.map((x) => x.text);

describe("useToasts", () => {
  it("一般、有按鈕、錯誤的提示各自停留不同時間後消失", () => {
    const t = mount();
    act(() => {
      t().toast("一般");
      t().toast("有按鈕", false, { label: "復原", onClick: () => {} });
      t().toast("錯誤", true);
    });
    expect(texts(t)).toEqual(["一般", "有按鈕", "錯誤"]);
    act(() => { vi.advanceTimersByTime(TOAST_MS.plain); });
    expect(texts(t)).toEqual(["有按鈕", "錯誤"]);
    act(() => { vi.advanceTimersByTime(TOAST_MS.action - TOAST_MS.plain); });
    expect(texts(t)).toEqual(["錯誤"]);
    act(() => { vi.advanceTimersByTime(TOAST_MS.err - TOAST_MS.action); });
    expect(texts(t)).toEqual([]);
  });

  it("手動關掉的提示不會影響其他提示的計時", () => {
    const t = mount();
    act(() => { t().toast("甲"); t().toast("乙"); });
    act(() => { t().dismiss(t().toasts[0].id); });
    expect(texts(t)).toEqual(["乙"]);
    act(() => { vi.advanceTimersByTime(TOAST_MS.plain); });
    expect(texts(t)).toEqual([]);
  });
});
