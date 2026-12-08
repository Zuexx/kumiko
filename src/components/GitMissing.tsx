import { useLoad } from "../hooks/useLoad";
import { openExternal } from "../ipc/native";
import { commands } from "../ipc/bindings";
import { adoErrText } from "../accounts";
import { tr } from "../i18n";

export const GIT_DOWNLOAD_URL = "https://git-scm.com/downloads";

export function GitMissing() {
  const git = useLoad("git", commands.gitCheck);
  if (git.data !== false) return null;
  return (
    <div className="gitmissing" role="alert">
      <span className="msg">{adoErrText("GIT_MISSING")}{tr("。裝好後按「重新檢查」。")}</span>
      <button className="btn" onClick={() => void openExternal(GIT_DOWNLOAD_URL).catch(() => {})}>{tr("下載 Git ↗")}</button>
      <button className="btn" disabled={git.loading} onClick={git.reload}>{git.loading ? tr("檢查中…") : tr("重新檢查")}</button>
    </div>
  );
}
