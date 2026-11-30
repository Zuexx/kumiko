import { useEffect, useState } from "react";
import type { Rejection } from "../ipc/api";
import type { MergeView } from "../merge";
import { relTime } from "../themes";
import { Frame } from "./ActionConfirm";
import { tr, trParts, trn } from "../i18n";

export interface PushRejectedProps {
  view: MergeView;
  rejection: Rejection;
  busy: boolean;
  /** 所在分頁是不是目前分頁；不是就不聽鍵盤與外部點擊 */
  active?: boolean;
  onForce: () => void;
  onPull: () => void;
  onClose: () => void;
}

/** 推送被拒：說明遠端有哪些提交會被蓋掉，選強制推送或先拉取合併。 */
export function PushRejected({ view, rejection: r, busy, active, onForce, onPull, onClose }: PushRejectedProps) {
  const [ack, setAck] = useState(false);
  const remote = r.upstream.split("/")[0];
  const n = r.remoteOnly.length;
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (active !== false && e.key === "Escape") onClose(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  return (
    <Frame view={view} danger anchor={null} active={active !== false} onClose={onClose}>
      <div className="mtitle danger"><span className="ic">⚠</span>{tr("推送被拒絕：遠端有你本機沒有的提交")}</div>
      <div className="mlead">{trn("{remote} 上的 {branch} 有下面 {n} 個提交，你本機的 {local} 沒有（可能是你剛剛退回過，或是別人推送了新的）。", { remote, branch: <b>{r.branch}</b>, n, local: r.branch })}</div>
      <div className="alist red">
        <h6>{tr("強制推送會蓋掉遠端的這些提交")}</h6>
        {r.remoteOnly.slice(0, 5).map((c) => (
          <div key={c.sha}><code>{c.sha.slice(0, 7)}</code><span className="subj">{c.subject}</span><span className="who">{c.author}・{relTime(c.when)}</span></div>
        ))}
        {n > 5 && <div className="more">{tr("還有 {n} 筆", { n: n - 5 })}</div>}
      </div>
      <div className="mwarn">{trParts("強制推送後，遠端會變成和你本機一樣。**已經拉取過的人**下次拉取會出問題，需要額外處理。這一步**沒辦法用復原上一步退回**。", {}, (s) => <b key={s}>{s}</b>)}</div>
      <div className="asafe">{tr("不想蓋掉的話，選「先拉取合併」：把遠端的提交合併進來，再正常推送。")}</div>
      <label className="aack"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /><span>{tr("我了解上面紅字列出的會被蓋掉")}</span></label>
      <div className="macts">
        {view !== "B" && <span className="kbd">{tr("Esc 取消")}</span>}
        <button className="btn" onClick={onClose}>{tr("取消")}</button>
        <button className="btn" disabled={busy} onClick={onPull}>{tr("先拉取合併")}</button>
        <button className="btn red" disabled={busy || !ack} onClick={onForce}>{tr("強制推送")}</button>
      </div>
    </Frame>
  );
}
