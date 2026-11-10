import { describe, expect, it } from "vitest";
import {
  activate, activeTab, blank, closeByRoot, closeTab, cycle, isMac, isOpen, jumpTo, keyAction, loadTabView, loadTabs,
  moveTab, newTab, openRoot, pageAttrs, saveTabView, saveTabs, tabName, type TabState,
} from "./tabs";

const st = (roots: (string | null)[], active = 0): TabState => {
  const list = roots.map((root, i) => ({ id: `t${i}`, root }));
  return { list, active: list[active].id };
};
const roots = (s: TabState) => s.list.map((t) => t.root);
const kv = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};
let n = 0;
const id = () => `n${++n}`;

describe("openRoot", () => {
  it("目前是儲存庫分頁：開在最後面的新分頁並切過去", () => {
    const s = openRoot(st(["/a", "/b"], 0), "/c", "x");
    expect(roots(s)).toEqual(["/a", "/b", "/c"]);
    expect(s.active).toBe("x");
  });
  it("目前是空白分頁：直接用它", () => {
    const s = openRoot(st(["/a", null], 1), "/c", "x");
    expect(roots(s)).toEqual(["/a", "/c"]);
    expect(s.active).toBe("t1");
  });
  it("已經開著：切過去，不重複開", () => {
    const s = openRoot(st(["/a", "/b"], 0), "/b", "x");
    expect(roots(s)).toEqual(["/a", "/b"]);
    expect(s.active).toBe("t1");
  });
  it("已經開著且是從空白分頁開的：切過去並關掉空白分頁", () => {
    const s = openRoot(st(["/a", null, "/b"], 1), "/a", "x");
    expect(roots(s)).toEqual(["/a", "/b"]);
    expect(s.active).toBe("t0");
  });
  it("路徑大小寫、斜線方向、結尾斜線不同也算同一個", () => {
    const s = openRoot(st(["D:/Labs/kumiko", "/b"], 1), "d:\\labs\\Kumiko\\", "x");
    expect(s.list).toHaveLength(2);
    expect(s.active).toBe("t0");
  });
});

describe("closeTab", () => {
  it("關掉目前分頁後停在右邊那個", () => {
    expect(closeTab(st(["/a", "/b", "/c"], 1), "t1", "x").active).toBe("t2");
  });
  it("右邊沒有就停在左邊", () => {
    expect(closeTab(st(["/a", "/b", "/c"], 2), "t2", "x").active).toBe("t1");
  });
  it("關掉別的分頁，目前分頁不變", () => {
    const s = closeTab(st(["/a", "/b", "/c"], 0), "t2", "x");
    expect(roots(s)).toEqual(["/a", "/b"]);
    expect(s.active).toBe("t0");
  });
  it("關掉最後一個留一個空白分頁", () => {
    expect(closeTab(st(["/a"]), "t0", "x")).toEqual({ list: [{ id: "x", root: null }], active: "x" });
  });
  it("不存在的編號不動", () => {
    const s = st(["/a"]);
    expect(closeTab(s, "nope", "x")).toBe(s);
  });
});

describe("newTab／activate／moveTab", () => {
  it("新分頁是空白的，放最後並切過去", () => {
    const s = newTab(st(["/a"]), "x");
    expect(s.list[s.list.length - 1]).toEqual({ id: "x", root: null });
    expect(s.active).toBe("x");
  });
  it("activate 不存在的編號不動", () => {
    const s = st(["/a", "/b"]);
    expect(activate(s, "t1").active).toBe("t1");
    expect(activate(s, "nope")).toBe(s);
  });
  it("moveTab 移到指定位置，超出範圍夾在兩端", () => {
    const s = st(["/a", "/b", "/c"]);
    expect(roots(moveTab(s, "t0", 2))).toEqual(["/b", "/c", "/a"]);
    expect(roots(moveTab(s, "t2", 0))).toEqual(["/c", "/a", "/b"]);
    expect(roots(moveTab(s, "t1", 99))).toEqual(["/a", "/c", "/b"]);
    expect(moveTab(s, "t0", 2).active).toBe("t0");
  });
});

describe("jumpTo／cycle", () => {
  const s = st(["/a", "/b", "/c"]);
  it("1～8 跳到第幾個，沒有那麼多就不動", () => {
    expect(jumpTo(s, 2).active).toBe("t1");
    expect(jumpTo(s, 5)).toBe(s);
  });
  it("9 跳到最後一個", () => {
    expect(jumpTo(s, 9).active).toBe("t2");
  });
  it("下一個／上一個循環", () => {
    expect(cycle(st(["/a", "/b", "/c"], 2), 1).active).toBe("t0");
    expect(cycle(st(["/a", "/b", "/c"], 0), -1).active).toBe("t2");
  });
});

describe("keyAction", () => {
  const k = (key: string, o: Partial<{ metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) =>
    ({ key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...o });
  it("Mac 用 ⌘、Windows 用 Ctrl", () => {
    expect(keyAction(k("t", { metaKey: true }), true)).toEqual({ kind: "new" });
    expect(keyAction(k("t", { ctrlKey: true }), true)).toBeNull();
    expect(keyAction(k("w", { ctrlKey: true }), false)).toEqual({ kind: "close" });
    expect(keyAction(k("w", { metaKey: true }), false)).toBeNull();
  });
  it("大寫字母（Caps Lock）也認", () => {
    expect(keyAction(k("O", { metaKey: true }), true)).toEqual({ kind: "open" });
  });
  it("數字跳分頁", () => {
    expect(keyAction(k("3", { metaKey: true }), true)).toEqual({ kind: "jump", n: 3 });
    expect(keyAction(k("0", { metaKey: true }), true)).toBeNull();
  });
  it("⌃Tab／⌃⇧Tab 兩個平台都是 Ctrl", () => {
    expect(keyAction(k("Tab", { ctrlKey: true }), true)).toEqual({ kind: "cycle", d: 1 });
    expect(keyAction(k("Tab", { ctrlKey: true, shiftKey: true }), false)).toEqual({ kind: "cycle", d: -1 });
  });
  it("多按了 Shift 或 Alt 不算", () => {
    expect(keyAction(k("t", { metaKey: true, shiftKey: true }), true)).toBeNull();
    expect(keyAction(k("t", { metaKey: true, altKey: true }), true)).toBeNull();
    expect(keyAction(k("t"), true)).toBeNull();
  });
});

describe("tabName／isOpen／isMac", () => {
  it("取最後一段資料夾名，結尾斜線與反斜線都可", () => {
    expect(tabName("/Users/z/kumiko/")).toBe("kumiko");
    expect(tabName("D:\\Labs\\kumiko")).toBe("kumiko");
  });
  it("isOpen 用 sameRoot 比", () => {
    expect(isOpen(st(["D:/a", null]), "d:\\A")).toBe(true);
    expect(isOpen(st(["D:/a"]), "D:/b")).toBe(false);
  });
  it("isMac 看平台字串", () => {
    expect(isMac("MacIntel")).toBe(true);
    expect(isMac("Win32")).toBe(false);
  });
});

describe("saveTabs／loadTabs", () => {
  it("存路徑（空白分頁不存）與目前分頁，讀回來順序與目前分頁一致", () => {
    const s = kv();
    saveTabs(st(["/a", null, "/b"], 2), s);
    expect(JSON.parse(s.m.get("kumiko.tabs")!)).toEqual(["/a", "/b"]);
    const t = loadTabs(id, s);
    expect(roots(t)).toEqual(["/a", "/b"]);
    expect(activeTab(t).root).toBe("/b");
  });
  it("目前是空白分頁時，讀回來停在第一個", () => {
    const s = kv();
    saveTabs(st(["/a", "/b", null], 2), s);
    expect(activeTab(loadTabs(id, s)).root).toBe("/a");
  });
  it("沒有存檔：一個空白分頁", () => {
    const t = loadTabs(id, kv());
    expect(t.list).toHaveLength(1);
    expect(activeTab(t).root).toBeNull();
  });
  it("存檔壞掉：一個空白分頁", () => {
    for (const bad of ["{", '"x"', "{}", "[]", "[1,2]", "null"]) {
      const t = loadTabs(id, kv({ "kumiko.tabs": bad }));
      expect(roots(t)).toEqual([null]);
    }
  });
  it("略過非字串與重複的路徑", () => {
    const t = loadTabs(id, kv({ "kumiko.tabs": '["/a", 3, "", "/A/", "/b"]' }));
    expect(roots(t)).toEqual(["/a", "/b"]);
  });
  it("目前分頁的存檔壞掉或找不到：停在第一個", () => {
    expect(activeTab(loadTabs(id, kv({ "kumiko.tabs": '["/a","/b"]', "kumiko.activeTab": "{" }))).root).toBe("/a");
    expect(activeTab(loadTabs(id, kv({ "kumiko.tabs": '["/a","/b"]', "kumiko.activeTab": '"/zzz"' }))).root).toBe("/a");
    expect(activeTab(loadTabs(id, kv({ "kumiko.tabs": '["/a","/b"]', "kumiko.activeTab": '"/B"' }))).root).toBe("/b");
  });
  it("每個分頁拿到不同編號", () => {
    const t = loadTabs(id, kv({ "kumiko.tabs": '["/a","/b"]' }));
    expect(new Set(t.list.map((x) => x.id)).size).toBe(2);
  });
});

describe("loadTabView／saveTabView", () => {
  it("預設 C，存了就讀回", () => {
    const s = kv();
    expect(loadTabView(s)).toBe("C");
    saveTabView("A", s);
    expect(loadTabView(s)).toBe("A");
  });
  it("不認得的值用預設", () => {
    expect(loadTabView(kv({ "kumiko.tabView": "Z" }))).toBe("C");
  });
});

it("blank 是一個空白分頁", () => {
  expect(blank("x")).toEqual({ list: [{ id: "x", root: null }], active: "x" });
});

describe("pageAttrs", () => {
  it("藏起來的分頁不能拿到焦點或鍵盤（inert），避免在看不到的分頁按到確認", () => {
    expect(pageAttrs(false)).toEqual({ className: "page hidden", inert: true });
  });
  it("目前分頁可操作", () => {
    expect(pageAttrs(true)).toEqual({ className: "page", inert: false });
  });
});

describe("closeByRoot", () => {
  it("關掉開著那個路徑的分頁", () => {
    expect(roots(closeByRoot(st(["/a", "/b", "/c"], 0), "/b", "x"))).toEqual(["/a", "/c"]);
  });
  it("路徑尾端斜線不影響；沒開著就不動", () => {
    expect(roots(closeByRoot(st(["/a", "/b"], 0), "/b/", "x"))).toEqual(["/a"]);
    const s = st(["/a"], 0);
    expect(closeByRoot(s, "/zzz", "x")).toBe(s);
  });
});
