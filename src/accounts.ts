// 帳號畫面的純邏輯：權杖到期判斷、錯誤碼轉白話、權杖頁網址。

import { tr } from "./i18n";
export type ExpiryState = "ok" | "soon" | "expired" | "unknown";

const SOON_DAYS = 14;
const DAY = 86_400_000;

/** expires（YYYY-MM-DD）距今天（本機日期）還有幾天；到期日當天是 0，格式不對回 null */
export function daysLeft(expires: string | null, now: Date): number | null {
  const m = expires ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(expires) : null;
  if (!m) return null;
  // 兩邊都當成「日曆日」比較：到期日照字面，今天取本機日期
  const end = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((end - today) / DAY);
}

/** 到期日當天仍可用（算 soon），到期日前 14 天內算 soon */
export function expiryState(expires: string | null, now: Date): ExpiryState {
  const left = daysLeft(expires, now);
  if (left === null) return "unknown";
  if (left < 0) return "expired";
  return left <= SOON_DAYS ? "soon" : "ok";
}

const ERR_TEXT: Record<string, string> = {
  ADO_NO_ACCOUNT: tr("還沒連接這個組織"),
  ADO_AUTH: tr("權杖錯誤或已過期，請換一組新的"),
  ADO_SCOPE: tr("權杖的權限不夠，請確認有勾選 Code（讀取與寫入）、Build（讀取）、Identity（讀取）"),
  ADO_IDENTITY_SCOPE: tr("找不到符合的人。權杖可能沒勾 Identity（讀取），目前只能從這個儲存庫過去的 PR 裡找人；到 Azure DevOps 編輯權杖加上這項即可搜尋整個組織"),
  ADO_NOT_FOUND: tr("找不到這個組織或儲存庫，請確認名稱"),
  ADO_NET: tr("連不上 Azure DevOps，請檢查網路"),
  ADO_STALE: tr("PR 有新的提交，請重新整理後再合併"),
  ADO_SOURCE_GONE: tr("PR 的來源提交不在本機，可能來源分支已刪除或被強制推送，請在瀏覽器看"),
  GH_NO_ACCOUNT: tr("還沒登入 GitHub"),
  GH_AUTH_EXPIRED: tr("GitHub 帳號已失效，請重新登入"),
  GH_NET: tr("連不上 GitHub，請檢查網路"),
  GH_NO_ACCESS: tr("這個帳號沒有權限，可能要到 GitHub 授權 Kumiko 存取這個組織"),
  GH_STALE: tr("PR 有新的提交，請重新整理後再合併"),
  GH_DEVICE_EXPIRED: tr("代碼過期了"),
  GH_DEVICE_DENIED: tr("你在瀏覽器拒絕了授權"),
  CLONE_EXISTS: tr("這個位置已經有東西"),
  CLONE_AUTH: tr("沒有權限下載這個儲存庫"),
  CLONE_NET: tr("連不上，請檢查網路"),
  KEYRING: tr("無法存取系統鑰匙圈，請確認 Kumiko 有權限"),
  GIT_MISSING: tr("這台電腦還沒裝 Git，Kumiko 需要它才能運作"),
};

const CLONE_FAILED = "CLONE_FAILED:";
export const GH_TOKEN_UNAVAILABLE = "GH_TOKEN_UNAVAILABLE:";

export function adoErrText(code: string): string {
  if (code.startsWith(CLONE_FAILED)) return tr("下載失敗：{v}", { v: code.slice(CLONE_FAILED.length) });
  if (code.startsWith(GH_TOKEN_UNAVAILABLE)) {
    return tr("拿不到 {v} 的權杖（gh 已登出這個帳號？）請在終端機執行 gh auth login 再登入一次", { v: code.slice(GH_TOKEN_UNAVAILABLE.length) });
  }
  return ERR_TEXT[code] ?? code;
}

/** 同 adoErrText，但失效與沒權限的訊息帶上帳號名稱 */
export function errWithAccount(code: string, login: string | null): string {
  if (!login) return adoErrText(code);
  if (code === "GH_AUTH_EXPIRED") return tr("GitHub 帳號 {login} 已失效，請重新登入", { login });
  if (code === "CLONE_AUTH") return tr("{v}（用 {login}）", { v: adoErrText(code), login });
  return adoErrText(code);
}

export function tokenPageUrl(org: string): string {
  return `https://dev.azure.com/${org}/_usersSettings/tokens`;
}
