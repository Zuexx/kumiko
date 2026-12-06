import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useRepoPoll } from "./useRepoPoll";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

let root: Root | null = null;
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { act(() => root?.unmount()); root = null; vi.useRealTimers(); });

function mount(repo: string | null, active: boolean) {
  const poll = vi.fn(() => Promise.resolve());
  function Probe(p: { repo: string | null; active: boolean }) { useRepoPoll(p.repo, p.active, poll); return null; }
  root = createRoot(document.createElement("div"));
  const render = (r: string | null, a: boolean) => act(() => root!.render(createElement(Probe, { repo: r, active: a })));
  render(repo, active);
  return { poll, render };
}

describe("useRepoPoll", () => {
  it("目前分頁每 4 秒讀一次，視窗拿到焦點也讀", () => {
    const { poll } = mount("/r", true);
    expect(poll).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(4000); });
    expect(poll).toHaveBeenCalledTimes(1);
    act(() => { window.dispatchEvent(new Event("focus")); });
    expect(poll).toHaveBeenCalledTimes(2);
    expect(poll).toHaveBeenLastCalledWith("/r");
  });

  it("背景分頁不讀，切回來立刻讀一次", () => {
    const { poll, render } = mount("/r", false);
    act(() => { vi.advanceTimersByTime(8000); window.dispatchEvent(new Event("focus")); });
    expect(poll).not.toHaveBeenCalled();
    render("/r", true);
    expect(poll).toHaveBeenCalledTimes(1);
  });

  it("還沒開好儲存庫時不讀；開好時不另外讀", () => {
    const { poll, render } = mount(null, true);
    act(() => { vi.advanceTimersByTime(4000); });
    expect(poll).not.toHaveBeenCalled();
    render("/r", true);
    expect(poll).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(4000); });
    expect(poll).toHaveBeenCalledTimes(1);
  });
});
