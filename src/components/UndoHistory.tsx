// 操作歷史清單：已復原的在上面、「目前狀態」分隔線、滑過「退回到這一步之前」標出範圍。

import { useState } from "react";
import type { UndoStep } from "../ipc/api";
import { relTime } from "../themes";
import { backRange, stepEffect, stepSource, stepTitle } from "../undo";
import { tr } from "../i18n";

const ICON: Record<string, string> = {
  commit: tr("提"), amend: tr("改"), merge: tr("併"), pull: tr("拉"), checkout: tr("換"), createBranch: tr("建"), deleteBranch: tr("刪"), deleteBranches: tr("刪"),
  deleteRemote: tr("刪"), discard: tr("捨"), stashPush: tr("存"), stashPop: tr("取"), stashApply: tr("套"), stashDrop: tr("刪"), stashRename: tr("名"), stashBranch: tr("分"), ignore: tr("忽"), revert: tr("反"), reset: tr("重"),
  cherryPick: tr("揀"), rebase: tr("基"), initial: tr("初"),
};

export function UndoHistory({ steps, compact, detail, busy, onBack, onRedoTo }: {
  steps: UndoStep[]; compact?: boolean; detail?: boolean; busy?: boolean;
  onBack: (i: number) => void; onRedoTo: (i: number) => void;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const range = new Set(hover === null ? [] : backRange(steps, hover).map((s) => s.id));
  const first = steps.findIndex((s) => !s.undone);
  return (
    <div className={`undo-hist${compact ? " compact" : ""}`}>
      {steps.map((s, i) => (
        <div key={s.id}>
          {i === first && <div className="undo-now">{tr("目前狀態")}</div>}
          <div className={`undo-row${s.undone ? " undone" : ""}${range.has(s.id) ? " hl" : ""}`}
            onClick={() => detail && setOpen(open === s.id ? null : s.id)}>
            <span className="ic">{ICON[s.kind] ?? "・"}</span>
            <span className="t" title={stepSource(s) ?? undefined}>{stepTitle(s).map((p, k) => (typeof p === "string" ? p : <code key={k}>{p.code}</code>))}</span>
            <span className="w">{relTime(s.time)}</span>
            {!compact && <span className="s">
              {s.external && <span className="undo-tag ext">{tr("Kumiko 外")}</span>}
              <span>{stepSource(s) ?? stepEffect(s, s.undone)}</span>
            </span>}
            {s.kind !== "initial" && (s.undone
              ? <button className="btn sm back" disabled={busy} onClick={(e) => { e.stopPropagation(); onRedoTo(i); }}>{tr("重做到這一步")}</button>
              : <button className="btn sm back" disabled={busy} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}
                  onClick={(e) => { e.stopPropagation(); setHover(null); onBack(i); }}>{i === first ? tr("復原這一步") : tr("退回到這一步之前")}</button>)}
            {detail && open === s.id && <div className="det"><StepDetail s={s} /></div>}
          </div>
        </div>
      ))}
      {first === -1 && steps.length > 0 && <div className="undo-now">{tr("目前狀態")}</div>}
      {steps.length === 0 && <div className="undo-empty">{tr("還沒有操作紀錄")}</div>}
    </div>
  );
}

function StepDetail({ s }: { s: UndoStep }) {
  const d = s.detail;
  return <>
    {d.files.map((f) => <div key={f} className="f">{f}</div>)}
    {s.external && <div>{tr("在 Kumiko 外做的（終端機或其他工具）：")}<code>{s.message}</code></div>}
    {s.external && s.kind === "reset" && <div className="warn">{tr("重設時捨棄的未提交變更 git 沒有留下，這部分救不回來。")}</div>}
    {d.sha && <div>{tr("提交")} <code>{d.sha.slice(0, 7)}</code></div>}
    <div>{stepEffect(s, s.undone)}</div>
  </>;
}
