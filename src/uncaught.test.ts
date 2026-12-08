import { describe, expect, it } from "vitest";
import { describeUncaught } from "./uncaught";

describe("describeUncaught", () => {
  it("把沒接住的錯誤寫成英文，含 stack", () => {
    const error = new TypeError("x is undefined");
    error.stack = "TypeError: x is undefined\n    at App (App.tsx:3:1)";
    expect(describeUncaught({ message: "Uncaught TypeError: x is undefined", error })).toBe(
      "Uncaught error: TypeError: x is undefined\n    at App (App.tsx:3:1)",
    );
  });

  it("stack 沒有開頭的錯誤名稱（WebKit）時補上", () => {
    const error = new Error("boom");
    error.stack = "App@App.tsx:3:1";
    expect(describeUncaught({ message: "boom", error })).toBe("Uncaught error: Error: boom\nApp@App.tsx:3:1");
  });

  it("丟出的不是 Error（或跨來源沒有細節）時用事件的訊息", () => {
    expect(describeUncaught({ message: "Script error.", error: null })).toBe("Uncaught error: Script error.");
  });

  it("沒接住的 Promise 拒絕：Error 用 stack，物件只記類型（可能帶 token 或指令參數），其他值照原樣", () => {
    const error = new Error("offline");
    error.stack = "Error: offline\n    at load (api.ts:9:2)";
    expect(describeUncaught({ reason: error })).toBe("Unhandled rejection: Error: offline\n    at load (api.ts:9:2)");
    expect(describeUncaught({ reason: "nope" })).toBe("Unhandled rejection: nope");
    expect(describeUncaught({ reason: { token: "ghp_secret" } })).toBe("Unhandled rejection: [Object not logged]");
    expect(describeUncaught({ reason: new Map([["token", "ghp_secret"]]) })).toBe("Unhandled rejection: [Map not logged]");
    expect(describeUncaught({ reason: Object.create(null) })).toBe("Unhandled rejection: [Object not logged]");
    expect(describeUncaught({ reason: undefined })).toBe("Unhandled rejection: undefined");
  });
});
