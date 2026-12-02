import { useEffect, useMemo, useState } from "react";
import type { BranchStatus, Ref } from "../ipc/api";
import { api, errText } from "../ipc/api";
import { buildJobs, tidyRows, upstreamOffers, type DeletePlan, type Jobs, type PlanItem, type TidyFilter, type DeleteCtx } from "../branchSelect";
import { tr } from "../i18n";

/** 刪除多個分支的確認窗：已合併預設勾、未合併預設不勾（勾了才強制刪）、不能刪的灰掉並寫原因 */
export function DeleteBranchesDialog({ plan, busy, onOk, onClose }: {
  plan: DeletePlan; busy: boolean; onOk: (jobs: Jobs) => void; onClose: () => void;
}) {
  const [checked, setChecked] = useState<Set<string>>(() => new Set([...plan.merged, ...plan.remote].map((x) => x.name)));
  const [withUp, setWithUp] = useState(false);
  const toggle = (n: string) => setChecked((s) => { const c = new Set(s); c.has(n) ? c.delete(n) : c.add(n); return c; });
  const offers = useMemo(() => upstreamOffers(plan, checked), [plan, checked]);
  const jobs = buildJobs(plan, checked, new Set(withUp ? offers : []));
  const n = jobs.local.length + jobs.remote.length;
  const hasRemote = jobs.remote.length > 0;
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);

  const row = (x: PlanItem, why: string) => (
    <label key={x.name} className="bd-row">
      <input type="checkbox" checked={checked.has(x.name)} onChange={() => toggle(x.name)} />
      <span className="nm">{x.name}</span><span className="why">{why}</span>
    </label>
  );
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal bd">
        <h3>{tr("刪除 {n} 個分支", { n: plan.merged.length + plan.unmerged.length + plan.remote.length })}</h3>
        {plan.merged.length > 0 && <div className="bd-grp">
          <div className="gh">{tr("已合併，可以安全刪除")}</div>
          {plan.merged.map((x) => row(x, tr("已合進目前分支或上游")))}
        </div>}
        {plan.unmerged.length > 0 && <div className="bd-grp warn">
          <div className="gh">{tr("還沒合併：勾了才會強制刪除")}</div>
          {plan.unmerged.map((x) => row(x, x.unique > 0 ? tr("有 {n} 個提交只在這裡", { n: x.unique }) : tr("還沒合併")))}
        </div>}
        {plan.remote.length > 0 && <div className="bd-grp warn">
          <div className="gh">{tr("遠端分支：會直接從遠端刪掉，其他人也會看不到")}</div>
          {plan.remote.map((x) => row(x, ""))}
        </div>}
        {plan.blocked.length > 0 && <div className="bd-grp no">
          <div className="gh">{tr("不能刪")}</div>
          {plan.blocked.map((x) => (
            <div key={x.name} className="bd-row dis"><input type="checkbox" disabled /><span className="nm">{x.name}</span><span className="why">{x.reason}</span></div>
          ))}
        </div>}
        {offers.length > 0 && (
          <label className="bd-opt">
            <input type="checkbox" checked={withUp} onChange={(e) => setWithUp(e.target.checked)} />
            {tr("一併刪除遠端分支（{n} 個有上游：{names}）", { n: offers.length, names: offers.join(", ") })}
          </label>
        )}
        {hasRemote && <p className="bd-note">{tr("遠端分支的刪除會分開記成各自的一步復原。")}</p>}
        <div className="acts">
          <button className="btn" onClick={onClose}>{tr("取消")}</button>
          <button className="btn danger" disabled={busy || n === 0} onClick={() => onOk(jobs)}>{tr("刪除 {n} 個", { n })}</button>
        </div>
      </div>
    </div>
  );
}

const FILTERS: { id: keyof TidyFilter; label: string }[] = [
  { id: "merged", label: tr("已合併") },
  { id: "gone", label: tr("上游已刪除") },
  { id: "stale", label: tr("超過 3 個月沒動") },
  { id: "remote", label: tr("遠端分支") },
];

/** 整理分支視窗：篩選出可以清的分支，勾選後交給刪除確認窗 */
export function TidyDialog({ root, refs, ctx, onDelete, onClose }: {
  root: string; refs: Ref[]; ctx: DeleteCtx; onDelete: (keys: string[]) => void; onClose: () => void;
}) {
  const [status, setStatus] = useState<BranchStatus[] | null>(null);
  const [err, setErr] = useState("");
  const [f, setF] = useState<TidyFilter>({ merged: true, gone: false, stale: false, remote: false });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  useEffect(() => { api.branchStatus(root).then(setStatus).catch((e) => setErr(errText(e))); }, [root]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  const rows = useMemo(() => (status ? tidyRows(refs, status, ctx, f, Math.floor(Date.now() / 1000)) : []), [refs, status, ctx, f]);
  const usable = rows.filter((r) => !r.blocked);
  const sel = usable.filter((r) => picked.has(r.key));
  const toggle = (k: string) => setPicked((s) => { const c = new Set(s); c.has(k) ? c.delete(k) : c.add(k); return c; });
  const allOn = usable.length > 0 && sel.length === usable.length;
  const ago = (t: number) => (t ? new Date(t * 1000).toLocaleDateString() : "");
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal bd wide">
        <h3>{tr("整理分支")}</h3>
        <div className="bd-chips">
          {FILTERS.map((x) => (
            <span key={x.id} className={`chip${f[x.id] ? " on" : ""}`} onClick={() => setF({ ...f, [x.id]: !f[x.id] })}>{x.label}</span>
          ))}
        </div>
        {err && <p>{err}</p>}
        {!status && !err && <p>{tr("讀取中…")}</p>}
        {status && <div className="bd-list">
          <label className="bd-row head">
            <input type="checkbox" checked={allOn} disabled={!usable.length} onChange={() => setPicked(allOn ? new Set() : new Set(usable.map((r) => r.key)))} />
            <span className="nm">{tr("全選")}</span>
          </label>
          {rows.map((r) => (
            <label key={r.key} className={`bd-row${r.blocked ? " dis" : ""}`}>
              <input type="checkbox" disabled={!!r.blocked} checked={!r.blocked && picked.has(r.key)} onChange={() => toggle(r.key)} />
              <span className="nm">{r.name}</span>
              <span className="when">{ago(r.time)}</span>
              <span className={`why ${r.blocked ? "" : r.merged ? "ok" : "warn"}`}>{r.blocked ?? (r.merged ? tr("已合併") : r.gone ? tr("上游已刪除，未合併") : tr("未合併"))}</span>
            </label>
          ))}
          {!rows.length && <div className="empty">{tr("沒有符合的分支")}</div>}
        </div>}
        <div className="acts">
          <span className="bd-count">{tr("已選 {n} 個", { n: sel.length })}</span>
          <button className="btn" onClick={onClose}>{tr("關閉")}</button>
          <button className="btn danger" disabled={!sel.length} onClick={() => onDelete(sel.map((r) => r.key))}>{tr("刪除 {n} 個…", { n: sel.length })}</button>
        </div>
      </div>
    </div>
  );
}
