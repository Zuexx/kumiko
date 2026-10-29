// 帳號畫面的純邏輯：權杖到期判斷、錯誤碼轉白話、權杖頁網址。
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
  ADO_NO_ACCOUNT: "還沒連接這個組織",
  ADO_AUTH: "權杖錯誤或已過期，請換一組新的",
  ADO_SCOPE: "權杖的權限不夠，請確認有勾選 Code（讀取與寫入）、Build（讀取）、Identity（讀取）",
  ADO_NOT_FOUND: "找不到這個組織或儲存庫，請確認名稱",
  ADO_NET: "連不上 Azure DevOps，請檢查網路",
  ADO_STALE: "PR 有新的提交，請重新整理後再合併",
  ADO_SOURCE_GONE: "PR 的來源提交不在本機，可能來源分支已刪除或被強制推送，請在瀏覽器看",
  KEYRING: "無法存取系統鑰匙圈，請確認 Kumiko 有權限",
};

export function adoErrText(code: string): string {
  return ERR_TEXT[code] ?? code;
}

export function tokenPageUrl(org: string): string {
  return `https://dev.azure.com/${org}/_usersSettings/tokens`;
}
