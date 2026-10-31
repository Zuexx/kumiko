// 操作歷史清單：已復原的在上面、「目前狀態」分隔線、滑過「退回到這一步之前」標出範圍。

import { useState } from "react";
import type { UndoStep } from "../api";
import { relTime } from "../themes";
import { backRange, stepEffect, stepSource, stepTitle } from "../undo";

const ICON: Record<string, string> = {
  commit: "提", amend: "改", merge: "併", pull: "拉", checkout: "換", createBranch: "建", deleteBranch: "刪",
  deleteRemote: "刪", discard: "捨", stashPush: "存", stashPop: "取", stashApply: "套", stashDrop: "刪", stashRename: "名", stashBranch: "分", ignore: "忽", revert: "反", reset: "重",
  cherryPick: "揀", rebase: "基", initial: "初",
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
          {i === first && <div className="undo-now">目前狀態</div>}
          <div className={`undo-row${s.undone ? " undone" : ""}${range.has(s.id) ? " hl" : ""}`}
            onClick={() => detail && setOpen(open === s.id ? null : s.id)}>
            <span className="ic">{ICON[s.kind] ?? "・"}</span>
            <span className="t" title={stepSource(s) ?? undefined}>{stepTitle(s).map((p, k) => (typeof p === "string" ? p : <code key={k}>{p.code}</code>))}</span>
            <span className="w">{relTime(s.time)}</span>
            {!compact && <span className="s">
              {s.external && <span className="undo-tag ext">Kumiko 外</span>}
              <span>{stepSource(s) ?? stepEffect(s, s.undone)}</span>
            </span>}
            {s.kind !== "initial" && (s.undone
              ? <button className="btn sm back" disabled={busy} onClick={(e) => { e.stopPropagation(); onRedoTo(i); }}>重做到這一步</button>
              : <button className="btn sm back" disabled={busy} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}
                  onClick={(e) => { e.stopPropagation(); setHover(null); onBack(i); }}>{i === first ? "復原這一步" : "退回到這一步之前"}</button>)}
            {detail && open === s.id && <div className="det"><StepDetail s={s} /></div>}
          </div>
        </div>
      ))}
      {first === -1 && steps.length > 0 && <div className="undo-now">目前狀態</div>}
      {steps.length === 0 && <div className="undo-empty">還沒有操作紀錄</div>}
    </div>
  );
}

function StepDetail({ s }: { s: UndoStep }) {
  const d = s.detail;
  return <>
    {d.files.map((f) => <div key={f} className="f">{f}</div>)}
    {s.external && <div>在 Kumiko 外做的（終端機或其他工具）：<code>{s.message}</code></div>}
    {s.external && s.kind === "reset" && <div className="warn">重設時捨棄的未提交變更 git 沒有留下，這部分救不回來。</div>}
    {d.sha && <div>提交 <code>{d.sha.slice(0, 7)}</code></div>}
    <div>{stepEffect(s, s.undone)}</div>
  </>;
}
