// 帳號畫面的純邏輯：權杖到期判斷、錯誤碼轉白話、權杖頁網址。
export type ExpiryState = "ok" | "soon" | "expired" | "unknown";

const SOON_DAYS = 14;
const DAY = 86_400_000;

/** expires 為 YYYY-MM-DD；到期日當天仍可用（算 soon），到期日前 14 天內算 soon */
export function expiryState(expires: string | null, now: Date): ExpiryState {
  if (!expires) return "unknown";
  const end = Date.parse(expires);
  if (Number.isNaN(end)) return "unknown";
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const left = Math.round((end - today) / DAY);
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
  KEYRING: "無法存取系統鑰匙圈，請確認 Kumiko 有權限",
};

export function adoErrText(code: string): string {
  return ERR_TEXT[code] ?? code;
}

export function tokenPageUrl(org: string): string {
  return `https://dev.azure.com/${org}/_usersSettings/tokens`;
}
