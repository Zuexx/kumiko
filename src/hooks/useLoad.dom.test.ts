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

  it("換回之前的 key 會重新載入，載入完成前不顯示上次的資料", async () => {
    const h = harness();
    await h.render("a");
    await act(async () => h.calls[0].resolve("A1"));
    await h.render("b");
    await h.render("a");
    expect(h.calls.map((c) => c.key)).toEqual(["a", "b", "a"]);
    expect(h.last()).toMatchObject({ data: null, err: null, loading: true });
    await act(async () => h.calls[2].resolve("A2"));
    expect(h.last()).toMatchObject({ data: "A2", loading: false });
  });

  it("換回之前的 key 時，上次的錯誤也不會留著", async () => {
    const h = harness();
    await h.render("a");
    await act(async () => h.calls[0].reject("壞了"));
    await h.render("b");
    await h.render("a");
    expect(h.last()).toMatchObject({ data: null, err: null, loading: true });
  });

  it("key 可以是函式，換成另一個函式就重新載入", async () => {
    const seen: Loaded<string>[] = [];
    const calls: string[] = [];
    function Probe({ k }: { k: () => Promise<string> }) {
      seen.push(useLoad(k, k));
      return null;
    }
    const make = (v: string) => () => { calls.push(v); return Promise.resolve(v); };
    const one = make("一"), two = make("二");
    root = createRoot(document.createElement("div"));
    await act(async () => root!.render(createElement(Probe, { k: one })));
    expect(seen[seen.length - 1]).toMatchObject({ data: "一", loading: false });
    await act(async () => root!.render(createElement(Probe, { k: two })));
    expect(calls).toEqual(["一", "二"]);
    expect(seen[seen.length - 1]).toMatchObject({ data: "二", loading: false });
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

  describe("refresh", () => {
    function refreshHarness() {
      const calls: Pending[] = [];
      const seen: Loaded<string>[] = [];
      function Probe({ k, v }: { k: string; v: number }) {
        seen.push(useLoad(k, () => new Promise<string>((resolve, reject) => calls.push({ key: `${k}${v}`, resolve, reject })), { refresh: v }));
        return null;
      }
      root = createRoot(document.createElement("div"));
      const render = (k: string, v: number) => act(() => root!.render(createElement(Probe, { k, v })));
      return { calls, last: () => seen[seen.length - 1], render };
    }

    it("同一個 key 換了 refresh：重新載入，載入完成前保留目前資料", async () => {
      const h = refreshHarness();
      await h.render("a", 1);
      await act(async () => h.calls[0].resolve("A1"));
      await h.render("a", 2);
      expect(h.calls.map((c) => c.key)).toEqual(["a1", "a2"]);
      expect(h.last()).toMatchObject({ data: "A1", loading: true });
      await act(async () => h.calls[1].resolve("A2"));
      expect(h.last()).toMatchObject({ data: "A2", loading: false });
    });

    it("refresh 沒變就不重新載入", async () => {
      const h = refreshHarness();
      await h.render("a", 1);
      await act(async () => h.calls[0].resolve("A1"));
      await h.render("a", 1);
      expect(h.calls).toHaveLength(1);
    });

    it("key 和 refresh 一起換：只載入一次，不保留舊 key 的資料", async () => {
      const h = refreshHarness();
      await h.render("a", 1);
      await act(async () => h.calls[0].resolve("A1"));
      await h.render("b", 2);
      expect(h.calls.map((c) => c.key)).toEqual(["a1", "b2"]);
      expect(h.last()).toMatchObject({ data: null, loading: true });
    });

    it("refresh 重新載入失敗：保留目前資料，顯示錯誤", async () => {
      const h = refreshHarness();
      await h.render("a", 1);
      await act(async () => h.calls[0].resolve("A1"));
      await h.render("a", 2);
      await act(async () => h.calls[1].reject("boom"));
      expect(h.last()).toMatchObject({ data: "A1", err: "boom", loading: false });
    });

    it("失敗後再 refresh：載入中就清掉錯誤，保留目前資料", async () => {
      const h = refreshHarness();
      await h.render("a", 1);
      await act(async () => h.calls[0].resolve("A1"));
      await h.render("a", 2);
      await act(async () => h.calls[1].reject("boom"));
      await h.render("a", 3);
      expect(h.last()).toMatchObject({ data: "A1", err: null, loading: true });
    });
  });
});
