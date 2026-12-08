import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ACTION_STASH_MSG } from "./commitActions";
import { AUTO_STASH_MSG, isMarkersErr } from "./backendText";
import { COUNT_FILES_UP_TO, GENERAL_TEMPLATE } from "./newRepo";
import { BASE_NAMES } from "./refs";
import { CHANGES_HEADING } from "./update";

const read = (path: string) => readFileSync(path, "utf8");
const rustConst = (file: string, name: string) =>
  new RegExp(`pub const ${name}: &str = verbatim!\\("([^"]*)"\\)`).exec(read(file))?.[1];

describe("和後端、發版流程共用的字串（改一邊另一邊要跟著改）", () => {
  it("自動存入的暫存訊息和後端寫進 git 的一字不差，前端靠它認出 Kumiko 存的暫存", () => {
    expect(ACTION_STASH_MSG).toBe(rustConst("src-tauri/src/actions.rs", "ACTION_STASH_MSG"));
    expect(AUTO_STASH_MSG).toBe(rustConst("src-tauri/src/commands.rs", "AUTO_STASH_MSG"));
  });

  it("後端「暫存的檔案裡還有衝突標記」的中英兩種訊息都認得", () => {
    const call = /tr!\("(暫存的檔案裡還有衝突標記[^"]*)", "([^"]*)"\)/.exec(read("src-tauri/src/commands.rs"));
    expect(call).not.toBeNull();
    expect(isMarkersErr(call![1])).toBe(true);
    expect(isMarkersErr(call![2])).toBe(true);
  });

  it("忽略清單範本的中文代號和後端的範本表一致，顯示時才翻", () => {
    expect(read("src-tauri/src/new_repo.rs")).toContain(`(verbatim!("${GENERAL_TEMPLATE}"), `);
  });

  it("資料夾檔案數數到的上限和後端一致，到上限時才顯示「N+」", () => {
    const rust = /const COUNT_FILES_UP_TO: usize = ([\d_]+);/.exec(read("src-tauri/src/new_repo.rs"))?.[1];
    expect(Number(rust?.replace(/_/g, ""))).toBe(COUNT_FILES_UP_TO);
  });

  it("主幹分支名單和後端整理提交用的一致，兩邊對「已在主幹上」的判斷才會相同", () => {
    const rust = /const BASE_NAMES: \[&str; \d+\] = \[([^\]]*)\];/.exec(read("src-tauri/src/organize.rs"))?.[1];
    expect(rust?.split(",").map((n) => n.trim().replace(/"/g, ""))).toEqual(BASE_NAMES);
  });

  it("更新說明的標題和 release.yml 寫進 Releases 的一致", () => {
    expect(read(".github/workflows/release.yml")).toContain(CHANGES_HEADING);
  });
});

describe("介面語言在其他模組載入前決定", () => {
  it("main.tsx 第一個 import 的是 localeInit，因為有些模組載入時就把字翻好放進常數", () => {
    const first = /^import\s+(?:[^"]*from\s+)?"([^"]+)"/m.exec(read("src/main.tsx"));
    expect(first?.[1]).toBe("./localeInit");
  });

  it("localeInit 只依賴 i18n 和後端語言設定，不會先載入在載入時呼叫 tr() 的模組", () => {
    const imports = [...read("src/localeInit.ts").matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
    expect(imports.sort()).toEqual(["./i18n", "./ipc/bindings"]);
  });

  it("舊名 Gitlane 的設定在 App 讀設定之前搬到新鍵名", () => {
    const main = read("src/main.tsx");
    expect(main.indexOf("migrateKeys(")).toBeGreaterThan(-1);
    expect(main.indexOf("migrateKeys(")).toBeLessThan(main.indexOf(".render("));
  });
});
