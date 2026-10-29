import { describe, expect, it } from "vitest";
import { adoErrText, daysLeft, expiryState, tokenPageUrl } from "./accounts";

describe("帳號", () => {
  const now = new Date(2026, 9, 29, 1, 0);
  it("剩幾天", () => {
    expect(daysLeft("2026-11-05", now)).toBe(7);
    expect(daysLeft("2026-10-29", now)).toBe(0);
    expect(daysLeft("2026-10-28", now)).toBe(-1);
    expect(daysLeft(null, now)).toBeNull();
    expect(daysLeft("壞的", now)).toBeNull();
  });
  it("到期狀態", () => {
    expect(expiryState("2026-11-20", now)).toBe("ok");
    expect(expiryState("2026-11-12", now)).toBe("soon");
    expect(expiryState("2026-10-29", now)).toBe("soon");
    expect(expiryState("2026-10-28", now)).toBe("expired");
    expect(expiryState(null, now)).toBe("unknown");
  });
  it("錯誤碼轉白話", () => {
    expect(adoErrText("ADO_AUTH")).toBe("權杖錯誤或已過期，請換一組新的");
    expect(adoErrText("KEYRING")).toBe("無法存取系統鑰匙圈，請確認 Kumiko 有權限");
    expect(adoErrText("ADO_SOURCE_GONE")).toContain("來源分支");
    expect(adoErrText("壞了")).toBe("壞了");
  });
  it("權杖頁網址", () => {
    expect(tokenPageUrl("contoso")).toBe("https://dev.azure.com/contoso/_usersSettings/tokens");
  });
});
