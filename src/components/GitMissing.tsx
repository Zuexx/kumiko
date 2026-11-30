import { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { api } from "../ipc/api";
import { adoErrText } from "../accounts";
import { tr } from "../i18n";

export const GIT_DOWNLOAD_URL = "https://git-scm.com/downloads";

/** 啟動時檢查一次 git；找不到才顯示頂端橫幅，可重新檢查。 */
export function GitMissing() {
  const [missing, setMissing] = useState(false);
  const [checking, setChecking] = useState(false);
  const check = async () => {
    setChecking(true);
    try {
      setMissing(!(await api.gitCheck()));
    } catch {
      setMissing(false);
    } finally {
      setChecking(false);
    }
  };
  useEffect(() => { void check(); }, []);
  if (!missing) return null;
  return (
    <div className="gitmissing" role="alert">
      <span className="msg">{adoErrText("GIT_MISSING")}{tr("。裝好後按「重新檢查」。")}</span>
      <button className="btn" onClick={() => void openUrl(GIT_DOWNLOAD_URL).catch(() => {})}>{tr("下載 Git ↗")}</button>
      <button className="btn" disabled={checking} onClick={() => void check()}>{checking ? tr("檢查中…") : tr("重新檢查")}</button>
    </div>
  );
}
