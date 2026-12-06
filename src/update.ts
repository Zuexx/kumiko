import { tr, verbatim } from "./i18n";

export const CHECK_EVERY_MS = 6 * 3600 * 1000;
export const FIRST_CHECK_MS = 5000;

export function errorText(code: string): string {
  switch (code) {
    case "UPDATE_NO_ACCOUNT": return tr("要先在「設定 › 帳號」登入 GitHub，才能檢查更新");
    case "GH_NO_ACCESS": return tr("目前的 GitHub 帳號看不到 Kumiko 的 repo，請換一個有權限的帳號");
    case "GH_AUTH_EXPIRED": return tr("GitHub 登入已過期，請到「設定 › 帳號」重新登入");
    case "GH_NET": return tr("連不上 GitHub，請檢查網路");
    default: return tr("更新失敗：{msg}", { msg: code });
  }
}

const mb = (n: number) => (n / 1048576).toFixed(1);

export function progressText(done: number, total: number | null): string {
  return total
    ? tr("下載中 {done} / {total} MB", { done: mb(done), total: mb(total) })
    : tr("下載中 {done} MB", { done: mb(done) });
}

export const CHANGES_HEADING = verbatim("## 這一版的變更");

export function notesList(body: string | null | undefined): string[] {
  if (!body) return [];
  const i = body.indexOf(CHANGES_HEADING);
  const part = i >= 0 ? body.slice(i) : body;
  return part.split("\n").filter((l) => l.startsWith("- ")).map((l) => l.slice(2).trim());
}
