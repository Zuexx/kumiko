import { useEffect, useRef, useState } from "react";
import { api, errText, type DirState, type Worktree, type WorktreeAdd, type WorktreeChanges } from "../ipc/api";
import { addableBranches, defaultWorktreeDir, displayPath, normPath } from "../worktree";
import { tr } from "../i18n";

type Mode = WorktreeAdd["mode"];

const useEsc = (onClose: () => void) => useEffect(() => {
  const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
  window.addEventListener("keydown", k);
  return () => window.removeEventListener("keydown", k);
}, [onClose]);

/** 新增工作樹：選現有分支、開新分支，或用遠端分支；資料夾預設放在 <主工作樹>/.worktrees/ 底下 */
export function AddWorktreeDialog({ list, local, remote, head, initial, onOk, onClose }: {
  list: Worktree[];
  local: string[];
  remote: string[];
  head: string | null;
  initial?: string;
  onOk: (a: WorktreeAdd, open: boolean) => Promise<void>;
  onClose: () => void;
}) {
  useEsc(onClose);
  const main = list.find((w) => w.isMain)?.path ?? "";
  const addable = addableBranches(local, list);
  const [mode, setMode] = useState<Mode>(initial && addable.includes(initial) ? "existing" : addable.length ? "existing" : "new");
  const [existing, setExisting] = useState(initial && addable.includes(initial) ? initial : addable[0] ?? "");
  const [name, setName] = useState("");
  const [start, setStart] = useState(head ?? "");
  const [rem, setRem] = useState(remote[0] ?? "");
  const [dir, setDir] = useState<string | null>(null);
  const [open, setOpen] = useState(true);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const win = /^[A-Za-z]:|\\/.test(main);

  const branch = mode === "existing" ? existing : mode === "new" ? name.trim() : rem.slice(rem.indexOf("/") + 1);
  const auto = branch ? defaultWorktreeDir(main, mode === "remote" ? rem : branch, mode === "remote") : "";
  const path = dir ?? auto;

  const submit = async () => {
    if (!branch || !path || busy) return;
    setBusy(true); setErr("");
    try {
      const st: DirState = await api.dirState(path);
      if (st === "occupied") { setErr(tr("這個資料夾已經有東西了，請換一個。")); setBusy(false); return; }
      await onOk({ path, mode, branch, start: mode === "new" ? start.trim() || null : mode === "remote" ? rem : null }, open);
    } catch (e) {
      setErr(errText(e)); setBusy(false);
    }
  };
  const seg = (m: Mode, label: string) => <span className={mode === m ? "on" : ""} onClick={() => setMode(m)}>{label}</span>;
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal bd" onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLElement).tagName !== "SELECT" && submit()}>
        <h3>{tr("新增工作樹")}</h3>
        <div className="wt-seg">
          {seg("existing", tr("現有分支"))}{seg("new", tr("新分支"))}{remote.length > 0 && seg("remote", tr("遠端分支"))}
        </div>
        {mode === "existing" && (
          <div className="wt-fld">
            <label>{tr("分支")}</label>
            {addable.length
              ? <select value={existing} onChange={(e) => setExisting(e.target.value)}>{addable.map((b) => <option key={b}>{b}</option>)}</select>
              : <div className="empty">{tr("每個本機分支都已經在某個工作樹裡了")}</div>}
          </div>
        )}
        {mode === "new" && <>
          <div className="wt-fld"><label>{tr("新分支名稱")}</label><input type="text" autoFocus value={name} onChange={(e) => setName(e.target.value)} spellCheck={false} /></div>
          <div className="wt-fld"><label>{tr("從哪裡開始")}</label><input type="text" value={start} onChange={(e) => setStart(e.target.value)} spellCheck={false} placeholder="HEAD" /></div>
        </>}
        {mode === "remote" && (
          <div className="wt-fld">
            <label>{tr("遠端分支（會建立同名的本機分支並追蹤它）")}</label>
            <select value={rem} onChange={(e) => setRem(e.target.value)}>{remote.map((b) => <option key={b}>{b}</option>)}</select>
          </div>
        )}
        <div className="wt-fld">
          <label>{tr("資料夾")}</label>
          <input type="text" value={displayPath(path, win)} onChange={(e) => setDir(e.target.value)} spellCheck={false} />
        </div>
        <label className="bd-opt" style={{ border: 0, paddingTop: 0 }}>
          <input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} />{tr("建立後在新分頁開啟")}
        </label>
        {err && <div className="wt-err">{err}</div>}
        <div className="acts">
          <button className="btn" onClick={onClose}>{tr("取消")}</button>
          <button className="btn pri" disabled={busy || !branch || !path || (mode === "existing" && !addable.length)} onClick={submit}>{tr("建立")}</button>
        </div>
      </div>
    </div>
  );
}

/** 移除工作樹：先查有沒有未提交的變更，有的話紅字警告，要明確確認才用 --force */
export function RemoveWorktreeDialog({ wt, onOk, onClose }: { wt: Worktree; onOk: (force: boolean) => Promise<void>; onClose: () => void }) {
  useEsc(onClose);
  const [ch, setCh] = useState<WorktreeChanges | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    if (wt.prunable) { setCh({ count: 0, files: [], operation: null }); return; }
    api.worktreeChanges(wt.path).then(setCh).catch((e) => setErr(errText(e)));
  }, [wt]);
  const risky = !!ch && (ch.count > 0 || !!ch.operation);
  const go = async () => {
    setBusy(true); setErr("");
    try { await onOk(risky); } catch (e) { if (alive.current) { setErr(errText(e)); setBusy(false); } }
  };
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal bd">
        <h3>{tr("移除工作樹 {name}？", { name: wt.branch ?? normPath(wt.path).split("/").pop() })}</h3>
        <p>{tr("會刪掉資料夾 {path}。分支 {b} 會留著。", { path: wt.path, b: wt.branch ?? "—" })}</p>
        {risky && ch && (
          <div className="wt-warn">
            {ch.count > 0 && <div>{tr("這個工作樹有 {n} 個檔案的變更還沒提交，移除後這些變更會消失：", { n: ch.count })}</div>}
            {ch.operation && <div>{tr("正在進行 {op}，還沒完成。", { op: ch.operation })}</div>}
            {ch.files.map((f) => <div key={f}><code>{f}</code></div>)}
            {ch.count > ch.files.length && <div>{tr("…還有 {n} 個", { n: ch.count - ch.files.length })}</div>}
          </div>
        )}
        {err && <div className="wt-err">{err}</div>}
        <div className="acts">
          <button className="btn" onClick={onClose}>{tr("取消")}</button>
          <button className="btn danger" disabled={busy || !ch} onClick={go}>{risky ? tr("丟掉變更並移除") : tr("移除")}</button>
        </div>
      </div>
    </div>
  );
}
