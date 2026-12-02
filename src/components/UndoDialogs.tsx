// 復原用的兩個對話框：退回多步前的確認、已推送的一步要反轉還是只在本機退回。外框沿用合併確認窗 A 版面。

import { useEffect, useState, type ReactNode } from "react";
import type { UndoStep } from "../ipc/api";
import { stepEffect, stepTitle } from "../undo";
import { tr, trn } from "../i18n";

const title = (s: UndoStep) => stepTitle(s).map((p, k) => (typeof p === "string" ? p : <code key={k}>{p.code}</code>));

function Frame({ onOk, onCancel, active, children }: { onOk: () => void; onCancel: () => void; active?: boolean; children: ReactNode }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (active === false) return;
      if (e.key === "Escape") onCancel();
      if (e.key === "Enter") { e.preventDefault(); onOk(); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  return <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}><div className="mconfirm a undo-dlg">{children}</div></div>;
}

/** 退回 N 步前列出會依序復原的步驟 */
export function BackConfirm({ steps, onOk, onCancel, active }: { steps: UndoStep[]; onOk: () => void; onCancel: () => void; active?: boolean }) {
  const n = steps.length;
  return (
    <Frame onOk={onOk} onCancel={onCancel} active={active}>
      <div className="mtitle">{tr("退回 {n} 步", { n })}</div>
      <div className="dsub">{tr("會從最新的開始，依序復原下面這些操作。之後都還能用「重做」做回來。")}</div>
      <div className="undo-steps">
        {steps.map((s, k) => {
          const lost = s.external && s.kind === "reset";
          return (
            <div key={s.id} className="st">
              <span className="n">{k + 1}</span>
              <div>{title(s)} {s.external && <span className="undo-tag ext">{tr("Kumiko 外")}</span>}</div>
              <div className={`r${lost ? " warn" : ""}`}>{lost ? tr("分支會指回去，但當時捨棄的未提交變更救不回來") : stepEffect(s, false).replace(tr("復原後："), "")}</div>
            </div>
          );
        })}
      </div>
      <div className="macts">
        <span className="kbd">{tr("Enter 確定　Esc 取消")}</span>
        <button className="btn" onClick={onCancel}>{tr("取消")}</button>
        <button className="btn pri" onClick={onOk}>{tr("退回 {n} 步", { n })}</button>
      </div>
    </Frame>
  );
}

/** 已推送的一步：新增反轉提交（建議）或只在本機退回 */
export function PushedChoice({ step, canRevert, onPick, onCancel, active }: {
  step: UndoStep; canRevert: boolean; onPick: (way: "local" | "revert") => void; onCancel: () => void; active?: boolean;
}) {
  const [way, setWay] = useState<"local" | "revert">(canRevert ? "revert" : "local");
  const ok = () => onPick(way);
  return (
    <Frame onOk={ok} onCancel={onCancel} active={active}>
      <div className="mtitle">{tr("這一步已經推送到 GitHub")}</div>
      <div className="dsub">{trn("要復原的是：{step}", { step: <b>{title(step)}</b> })}<br />{tr("GitHub 上已經有這筆（下圖的 C）。選一種做法：")}</div>
      {canRevert && (
        <div className={`undo-choice${way === "revert" ? " on" : ""}`} onClick={() => setWay("revert")}>
          <span className="rd" />
          <div><b>{tr("新增一筆反轉提交")}<span className="rec">{tr("建議")}</span></b><ul>
            <li>{tr("多一筆提交，內容剛好把 C 的變更抵銷")}</li>
            <li>{tr("C 的紀錄還在，GitHub 和本機都看得到")}</li>
            <li>{tr("之後照常推送就好，別人已經拉取也沒問題")}</li>
          </ul></div>
          <MiniDiagram kind="revert" />
        </div>
      )}
      <div className={`undo-choice${way === "local" ? " on" : ""}`} onClick={() => setWay("local")}>
        <span className="rd" />
        <div><b>{tr("只在本機退回")}</b><ul>
          <li>{tr("本機拿掉 C，變更放回已暫存區")}</li>
          <li className="warn">{tr("GitHub 上的 C 還在，下次拉取會把它拿回來；要「強制推送」GitHub 才會也拿掉")}</li>
          <li className="warn">{tr("別人如果已經拉取了 C，強制推送後他那邊會亂掉。只有你自己用這個分支才選這個")}</li>
        </ul></div>
        <MiniDiagram kind="reset" />
      </div>
      <div className="macts">
        <span className="kbd">{tr("Enter 確定　Esc 取消")}</span>
        <button className="btn" onClick={onCancel}>{tr("取消")}</button>
        <button className="btn pri" onClick={ok}>{way === "revert" ? tr("新增反轉提交") : tr("在本機退回")}</button>
      </div>
    </Frame>
  );
}

/** 小圖：上列 GitHub、下列本機 */
function MiniDiagram({ kind }: { kind: "revert" | "reset" }) {
  const line = "var(--ren)";
  const dot = (x: number, y: number, c: string, dash?: boolean) =>
    <circle key={`d${x}-${y}`} cx={x} cy={y} r={5} fill="var(--bg)" stroke={c} strokeWidth={2} strokeDasharray={dash ? "2 2" : undefined} />;
  const lbl = (x: number, y: number, t: string, c = "var(--muted)") =>
    <text key={`t${x}-${y}`} x={x} y={y} fill={c} fontSize={10} fontFamily="var(--font)">{t}</text>;
  const path = (x1: number, x2: number, y: number) => <path key={`p${y}`} d={`M${x1} ${y}H${x2}`} stroke={line} strokeWidth={2} />;
  const rows = ([[18, "GitHub"], [52, tr("本機")]] as const).flatMap(([y, name], row) => {
    const out = [lbl(2, y + 4, name)];
    if (kind === "revert") {
      out.push(path(54, 170, y), dot(58, y, line), dot(90, y, line), dot(122, y, line), dot(158, y, "var(--add)"), lbl(118, y - 9, "C"), lbl(150, y - 9, tr("C 反轉"), "var(--add)"));
    } else if (row === 0) {
      out.push(path(54, 122, y), dot(58, y, line), dot(90, y, line), dot(122, y, line), lbl(118, y - 9, "C"));
    } else {
      out.push(path(54, 90, y), dot(58, y, line), dot(90, y, line), dot(122, y, "var(--del)", true), lbl(112, y - 9, tr("C 拿掉"), "var(--del)"));
    }
    return out;
  });
  return <div className="undo-mini"><svg width={178} height={66}>{rows}</svg></div>;
}
