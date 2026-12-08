import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { DiffView } from "./DiffView";
import type { Diff } from "../ipc/types";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });

const TEXT = "diff --git a/f b/f\n--- a/f\n+++ b/f\n@@ -1,2 +1,3 @@\n a\n+b\n+c\n";
const ok = () => Promise.resolve<Diff>({ text: TEXT, binary: false, truncated: false });

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; });

async function show(load: () => Promise<Diff>) {
  await act(async () => root!.render(createElement(DiffView, { path: "f", label: "L", load, ops: "unstaged", onApply: () => {} })));
}
const text = (sel: string) => host!.querySelector(sel)?.textContent ?? null;

describe("DiffView 重新載入", () => {
  it("失敗時保留 +N −M 和選取的行；再重新載入時先清掉錯誤", async () => {
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    await show(ok);
    act(() => {
      host!.querySelector(".dl.add .ln")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      window.dispatchEvent(new MouseEvent("mouseup"));
    });
    expect(text(".selbar")).toContain("1");

    await show(() => Promise.reject("boom"));
    expect(text(".diffnote")).toBe("boom");
    expect(text(".dcount")).toBe("+2 −0");
    expect(text(".selbar")).toContain("1");

    await show(() => new Promise<Diff>(() => {}));
    expect(text(".diffnote")).toBeNull();
    expect(text(".dcount")).toBe("+2 −0");
  });
});
