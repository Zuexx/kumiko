import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useLoad, type Loaded } from "./useLoad";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

interface Pending { key: string; resolve: (v: string) => void; reject: (e: unknown) => void }

let root: Root | null = null;
afterEach(() => { act(() => root?.unmount()); root = null; });

function harness() {
  const calls: Pending[] = [];
  const seen: Loaded<string>[] = [];
  const load = (key: string) => new Promise<string>((resolve, reject) => calls.push({ key, resolve, reject }));
  function Probe({ k }: { k: string | null }) {
    seen.push(useLoad(k, () => load(k!)));
    return null;
  }
  const el = document.createElement("div");
  root = createRoot(el);
  const render = (k: string | null) => act(() => root!.render(createElement(Probe, { k })));
  return { calls, last: () => seen[seen.length - 1], render };
}

describe("useLoad", () => {
  it("key 是 null 時不載入", async () => {
    const h = harness();
    await h.render(null);
    expect(h.calls).toHaveLength(0);
    expect(h.last()).toMatchObject({ data: null, err: null, loading: false });
  });

  it("載入中、載入完成、失敗", async () => {
    const h = harness();
    await h.render("a");
    expect(h.last()).toMatchObject({ data: null, loading: true });
    await act(async () => h.calls[0].resolve("A"));
    expect(h.last()).toMatchObject({ data: "A", err: null, loading: false });
    await h.render("b");
    await act(async () => h.calls[1].reject("壞了"));
    expect(h.last()).toMatchObject({ data: null, err: "壞了", loading: false });
  });

  it("換 key 後馬上看不到舊 key 的資料", async () => {
    const h = harness();
    await h.render("a");
    await act(async () => h.calls[0].resolve("A"));
    await h.render("b");
    expect(h.last()).toMatchObject({ data: null, loading: true });
  });

  it("舊 key 晚回來的結果不會蓋掉新 key", async () => {
    const h = harness();
    await h.render("a");
    await h.render("b");
    await act(async () => h.calls[1].resolve("B"));
    await act(async () => h.calls[0].resolve("A"));
    expect(h.last()).toMatchObject({ data: "B" });
  });

  it("reload 重新載入時保留目前資料，標成載入中", async () => {
    const h = harness();
    await h.render("a");
    await act(async () => h.calls[0].resolve("A1"));
    await act(async () => h.last().reload());
    expect(h.calls).toHaveLength(2);
    expect(h.last()).toMatchObject({ data: "A1", loading: true });
    await act(async () => h.calls[1].resolve("A2"));
    expect(h.last()).toMatchObject({ data: "A2", loading: false });
  });
});
