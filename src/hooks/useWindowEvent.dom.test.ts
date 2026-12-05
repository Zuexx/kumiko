import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useEscapeClosesTopLayer, useWindowEvent } from "./useWindowEvent";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

let root: Root | null = null;
afterEach(() => { act(() => root?.unmount()); root = null; });

const press = (key: string) => window.dispatchEvent(new KeyboardEvent("keydown", { key }));

function mount(props: { label: string; enabled?: boolean }, got: string[]) {
  function Probe({ label, enabled }: { label: string; enabled?: boolean }) {
    useWindowEvent("keydown", (e) => got.push(`${label}:${e.key}`), { enabled });
    return null;
  }
  root ??= createRoot(document.createElement("div"));
  act(() => root!.render(createElement(Probe, props)));
}

describe("useWindowEvent", () => {
  it("呼叫的是最新一次 render 的處理函式", () => {
    const got: string[] = [];
    mount({ label: "一" }, got);
    mount({ label: "二" }, got);
    press("Escape");
    expect(got).toEqual(["二:Escape"]);
  });

  it("enabled 為 false 時不聽，卸載後也不聽", () => {
    const got: string[] = [];
    mount({ label: "x", enabled: false }, got);
    press("a");
    mount({ label: "x" }, got);
    press("b");
    act(() => root!.unmount());
    root = null;
    press("c");
    expect(got).toEqual(["x:b"]);
  });
});

describe("useEscapeClosesTopLayer", () => {
  it("Esc 只關這一層，比它早掛和晚掛的 window 監聽都收不到", () => {
    const got: string[] = [];
    const below = (e: KeyboardEvent) => got.push(`下層:${e.key}`);
    window.addEventListener("keydown", below);
    function Layer() {
      useEscapeClosesTopLayer(() => got.push("上層關"));
      return null;
    }
    root = createRoot(document.createElement("div"));
    act(() => root!.render(createElement(Layer)));
    const later = (e: KeyboardEvent) => got.push(`晚掛:${e.key}`);
    window.addEventListener("keydown", later);
    const hit = (key: string) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    hit("Escape");
    hit("a");
    window.removeEventListener("keydown", below);
    window.removeEventListener("keydown", later);
    expect(got).toEqual(["上層關", "下層:a", "晚掛:a"]);
  });
});
