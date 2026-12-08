import { useRef, useState } from "react";
import { commands } from "../ipc/bindings";
import { useLoad } from "../hooks/useLoad";
import { useEscapeClosesTopLayer, useWindowEvent } from "../hooks/useWindowEvent";
import { clampToViewport, usePlacement } from "../hooks/usePlacement";
import type { IgnoreRule } from "../fileMenu";
import { tr } from "../i18n";

function useIgnoreHits(repo: string, rules: IgnoreRule[]) {
  const patterns = rules.map((r) => r.pattern);
  const { data: hits, err } = useLoad(`${repo}\n${patterns.join("\n")}`, () => commands.ignorePreview(repo, patterns));
  return { hits, err };
}

const names = (l: string[], n = 3) => l.slice(0, n).map((p) => p.split("/").pop()).join(tr("、")) + (l.length > n ? "…" : "");

export interface IgnoreProps {
  repo: string;
  rules: IgnoreRule[];
  onAdd: (pattern: string, untrack: boolean) => void;
  onClose: () => void;
}

export function IgnoreDialog({ repo, rules, onAdd, onClose }: IgnoreProps) {
  const { hits, err } = useIgnoreHits(repo, rules);
  const [pick, setPick] = useState(0);
  const [untrack, setUntrack] = useState(true);
  const hit = hits?.[pick];
  const submit = () => { onAdd(rules[pick].pattern, untrack && !!hit?.tracked.length); onClose(); };
  useEscapeClosesTopLayer(onClose);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal ignore-dlg" tabIndex={-1} autoFocus onKeyDown={(e) => { if (e.key === "Enter") submit(); }}>
        <h3>{tr("加入忽略清單")}</h3>
        <p>{tr("寫進儲存庫根目錄的 .gitignore，之後 Git 不會再列出符合的檔案。")}</p>
        {rules.map((r, i) => {
          const h = hits?.[i];
          return (
            <div key={r.pattern} className={`ig-opt${pick === i ? " on" : ""}`} onClick={() => setPick(i)}>
              <span className="r" />
              <div>
                <code>{r.pattern}</code>
                <small>{r.label}{h ? tr("，目前符合 {n} 個", { n: h.matched.length }) + (h.matched.length > 1 ? tr("：{names}", { names: names(h.matched) }) : "") : ""}</small>
              </div>
            </div>
          );
        })}
        {err && <p className="err">{err}</p>}
        {!!hit?.tracked.length && (
          <label className="ig-chk">
            <input type="checkbox" checked={untrack} onChange={(e) => setUntrack(e.target.checked)} />
            {tr("其中 {n} 個已在版本控制裡（{names}），一併停止追蹤（檔案留在磁碟上）", { n: hit.tracked.length, names: names(hit.tracked) })}
          </label>
        )}
        <div className="acts">
          <button className="btn" onClick={onClose}>{tr("取消")}</button>
          <button className="btn pri" onClick={submit}>{tr("加入")}</button>
        </div>
      </div>
    </div>
  );
}

export function IgnoreCard({ repo, rules, onAdd, onClose, x, y }: IgnoreProps & { x: number; y: number }) {
  const { hits, err } = useIgnoreHits(repo, rules);
  const [pick, setPick] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const pos = usePlacement(ref, `${x},${y}`, (el) => clampToViewport(el, x, y, 8)) ?? { x, y };
  useWindowEvent("mousedown", (e) => { if (!ref.current?.contains(e.target as Node)) onClose(); });
  useEscapeClosesTopLayer(onClose);
  const hit = hits?.[pick];
  const n = hit?.tracked.length ?? 0;
  return (
    <div className="ig-card" ref={ref} style={{ left: pos.x, top: pos.y }}>
      <h5>{tr("加入忽略清單（寫進 .gitignore）")}</h5>
      <div>{rules.map((r, i) => <span key={r.pattern} className={`pill${pick === i ? " on" : ""}`} title={r.label} onClick={() => setPick(i)}>{r.pattern}</span>)}</div>
      <div className="hit">
        {err ?? (!hit ? tr("計算中…") : tr("{label}，符合 {n} 個檔案", { label: rules[pick].label, n: hit.matched.length }) + (n ? tr("；{names} 已追蹤，會一併停止追蹤", { names: names(hit.tracked) }) : ""))}
      </div>
      <div className="acts">
        <button className="btn sm" onClick={onClose}>{tr("取消")}</button>
        <button className="btn sm pri" onClick={() => { onAdd(rules[pick].pattern, n > 0); onClose(); }}>{tr("加入")}</button>
      </div>
    </div>
  );
}
