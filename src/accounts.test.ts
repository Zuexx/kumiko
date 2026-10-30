import { describe, expect, it } from "vitest";
import { adoErrText, errWithAccount, daysLeft, expiryState, tokenPageUrl } from "./accounts";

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
    expect(adoErrText("GIT_MISSING")).toBe("這台電腦還沒裝 Git，Kumiko 需要它才能運作");
    expect(adoErrText("ADO_SOURCE_GONE")).toContain("來源分支");
    expect(adoErrText("壞了")).toBe("壞了");
    expect(adoErrText("GH_STALE")).toBe("PR 有新的提交，請重新整理後再合併");
    expect(adoErrText("GH_NO_ACCESS")).toContain("授權 Kumiko");
  });
  it("權杖頁網址", () => {
    expect(tokenPageUrl("contoso")).toBe("https://dev.azure.com/contoso/_usersSettings/tokens");
  });
  it("GitHub 與下載的錯誤碼轉白話", () => {
    expect(adoErrText("GH_AUTH_EXPIRED")).toBe("GitHub 帳號已失效，請重新登入");
    expect(adoErrText("GH_NO_ACCOUNT")).toBe("還沒登入 GitHub");
    expect(adoErrText("GH_NET")).toBe("連不上 GitHub，請檢查網路");
    expect(adoErrText("GH_DEVICE_EXPIRED")).toBe("代碼過期了");
    expect(adoErrText("GH_DEVICE_DENIED")).toBe("你在瀏覽器拒絕了授權");
    expect(adoErrText("CLONE_EXISTS")).toBe("這個位置已經有東西");
    expect(adoErrText("CLONE_AUTH")).toBe("沒有權限下載這個儲存庫");
    expect(adoErrText("CLONE_NET")).toBe("連不上，請檢查網路");
    expect(adoErrText("CLONE_FAILED:fatal: x")).toBe("下載失敗：fatal: x");
  });
  it("拿不到 gh 的權杖", () => {
    const t = adoErrText("GH_TOKEN_UNAVAILABLE:zuexx");
    expect(t).toContain("拿不到 zuexx 的權杖（gh 已登出這個帳號？）");
    expect(t).toContain("gh auth login");
    expect(errWithAccount("GH_TOKEN_UNAVAILABLE:zuexx", "zuexx")).toBe(t);
  });
  it("錯誤附上帳號名稱", () => {
    expect(errWithAccount("GH_AUTH_EXPIRED", "zuexx")).toBe("GitHub 帳號 zuexx 已失效，請重新登入");
    expect(errWithAccount("CLONE_AUTH", "zuexx")).toBe("沒有權限下載這個儲存庫（用 zuexx）");
    expect(errWithAccount("CLONE_AUTH", null)).toBe("沒有權限下載這個儲存庫");
    expect(errWithAccount("GH_NET", "zuexx")).toBe("連不上 GitHub，請檢查網路");
  });
});
