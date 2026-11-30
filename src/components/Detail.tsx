import { useEffect, useMemo, useState, type ReactNode } from "react";
import { api, errText, type Commit, type FileChange, type Status } from "../ipc/api";
import { hue, initials } from "../themes";
import { wipFiles, type WipFile } from "../wip";
import { FileTree, type FileItem } from "./FileTree";

export type { WipFile, WipKind } from "../wip";
import { IcMinus, IcPlus, IcUndo, IcUnresolve } from "./icons";
import { dateLocale, tr } from "../i18n";

export type TreeMode = "tree" | "list";

function Seg({ mode, set }: { mode: TreeMode; set: (m: TreeMode) => void }) {
  return (
    <div className="seg">
      <span className={mode === "list" ? "on" : ""} onClick={() => set("list")}>{tr("路徑")}</span>
      <span className={mode === "tree" ? "on" : ""} onClick={() => set("tree")}>{tr("樹狀")}</span>
    </div>
  );
}

/** 提交者頭像；沒有網址或載入失敗時顯示姓名縮寫。size 不給就用 .av 的預設大小 */
export function CommitAvatar({ name, avatar, size }: { name: string; avatar: string; size?: number }) {
  const [bad, setBad] = useState(false);
  const dim = size ? { width: size, height: size, fontSize: Math.round(size * 0.45) } : undefined;
  if (avatar && !bad) return <img className="av" src={avatar} onError={() => setBad(true)} alt="" style={dim} />;
  return <div className="av" style={{ ...dim, background: `hsl(${hue(name)} 45% 42%)` }}>{initials(name)}</div>;
}

const Avatar = ({ c }: { c: Commit }) => <CommitAvatar name={c.author} avatar={c.avatar} />;

// ---------- 提交詳情 ----------

interface CommitProps {
  repo: string;
  commit: Commit;
  treeMode: TreeMode;
  setTreeMode: (m: TreeMode) => void;
  selectedKey: string | null;
  onFile: (f: FileChange) => void;
  onJump: (hash: string) => void;
  onCopy: (text: string) => void;
  onFileMenu?: (f: FileChange, x: number, y: number) => void;
  /** 檔案清單下方的額外內容（例如檔案歷史附的小差異） */
  extra?: ReactNode;
}

export function CommitDetail({ repo, commit: c, treeMode, setTreeMode, selectedKey, onFile, onJump, onCopy, onFileMenu, extra }: CommitProps) {
  const [files, setFiles] = useState<FileChange[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setFiles(null); setErr(null);
    api.commitFiles(repo, c.hash).then((f) => live && setFiles(f)).catch((e) => live && setErr(errText(e)));
    return () => { live = false; };
  }, [repo, c.hash]);
  const items: FileItem[] = useMemo(() => (files ?? []).map((f) => ({ key: f.path, path: f.path, status: f.status, origPath: f.origPath })), [files]);

  return (
    <>
      <div className="dsec">
        <div className="title">{c.subject}</div>
        {c.body && <pre className="body">{c.body}</pre>}
        <div className="meta">
          <Avatar c={c} />
          <div>
            <div className="who">{c.author}</div>
            {new Date(c.time * 1000).toLocaleString(dateLocale())}
          </div>
        </div>
        <div className="hash">
          <span>{tr("提交")} <code title={tr("複製完整編號")} onClick={() => onCopy(c.hash)}>{c.hash.slice(0, 7)}</code></span>
          {c.parents.length > 0 && (
            <span>{tr("父")} {c.parents.map((p) => <code key={p} title={tr("跳到這個提交")} onClick={() => onJump(p)} style={{ marginRight: 4 }}>{p.slice(0, 7)}</code>)}</span>
          )}
        </div>
      </div>
      {err ? <div className="empty">{err}</div>
        : !files ? <div className="empty">{tr("載入中…")}</div>
        : (
          <>
            <div className="ftool">
              <span>{tr("{n} 個檔案變更", { n: files.length })}{c.parents.length > 1 ? tr("（相對第一個父提交）") : ""}</span>
              <Seg mode={treeMode} set={setTreeMode} />
            </div>
            <FileTree items={items} mode={treeMode} selectedKey={selectedKey}
              onSelect={(f) => onFile(files.find((x) => x.path === f.path)!)}
              onContext={onFileMenu && ((f, x, y) => onFileMenu(files.find((g) => g.path === f.path)!, x, y))} />
          </>
        )}
      {extra}
    </>
  );
}

// ---------- 進行中的變更 ----------

interface WipProps {
  status: Status;
  headBranch: string | null;
  treeMode: TreeMode;
  setTreeMode: (m: TreeMode) => void;
  selectedKey: string | null;
  busy: boolean;
  summary: string;
  setSummary: (s: string) => void;
  description: string;
  setDescription: (s: string) => void;
  amend: boolean;
  setAmend: (b: boolean) => void;
  onFile: (f: WipFile) => void;
  onStage: (paths: string[]) => void;
  onUnstage: (paths: string[]) => void;
  onUnresolve: (path: string) => void;
  onDiscard: (files: WipFile[]) => void;
  onCommit: () => void;
  onAbort: () => void;
  onContinue: () => void;
  /** 橫幅下方的補充提醒（例如合併前自動存入的暫存） */
  note?: string;
  onFileMenu?: (f: WipFile, x: number, y: number) => void;
}

export function WipDetail(p: WipProps) {
  const { unstaged, staged, conflicts } = useMemo(() => wipFiles(p.status), [p.status]);
  const total = new Set(p.status.entries.map((e) => e.path)).size;
  const canCommit = !p.busy && !!p.summary.trim() && conflicts.length === 0 && (staged.length > 0 || unstaged.length > 0 || p.amend);
  const opName: Record<string, string> = { merge: tr("合併"), rebase: "rebase", "cherry-pick": "cherry-pick", revert: tr("還原") };
  const op = opName[p.status.operation ?? ""] ?? p.status.operation ?? "";
  const org = p.status.organize;

  return (
    <>
      <div className="dsec">
        <div className="title">{tr("進行中的變更")}</div>
        <div className="meta">{p.headBranch ?? tr("分離的 HEAD")} · {tr("{n} 個檔案", { n: total })}</div>
      </div>
      {p.status.operation && (
        <div className="opbanner">
          {org ? tr("整理提交中：第 {a}／{b} 筆", { a: org[0], b: org[1] }) : tr("正在進行{op}", { op })}{conflicts.length ? tr("，還有 {length} 個衝突要解決，點檔案開啟衝突編輯器", { length: conflicts.length }) : tr("，衝突都解決了")}
          {p.note && <div className="opnote">{p.note}</div>}
          <div className="acts">
            <button className="btn danger" disabled={p.busy} onClick={p.onAbort}>{org ? tr("放棄整理") : tr("中止{op}", { op })}</button>
            {!conflicts.length && <button className="btn pri" disabled={p.busy} onClick={p.onContinue}>{p.status.operation === "merge" ? tr("完成合併") : org ? tr("繼續整理") : tr("繼續{op}", { op })}</button>}
          </div>
        </div>
      )}
      {conflicts.length > 0 && (
        <>
          <div className="grp">{tr("衝突 ({length})", { length: conflicts.length })}</div>
          <FileTree items={conflicts} mode={p.treeMode} selectedKey={p.selectedKey} onSelect={(f) => p.onFile(f as WipFile)}
            actions={(f) => <button className="icobtn" title={tr("標記為已解決（暫存）")} onClick={() => p.onStage([f.path])}><IcPlus /></button>} />
        </>
      )}
      <div className="grp">
        {tr("未暫存 ({length})", { length: unstaged.length })}
        <span className="acts">
          <Seg mode={p.treeMode} set={p.setTreeMode} />
          <button className="btn danger" disabled={!unstaged.length || p.busy} onClick={() => p.onDiscard(unstaged)}>{tr("全部捨棄")}</button>
          <button className="btn" disabled={!unstaged.length || p.busy} onClick={() => p.onStage([])}>{tr("全部暫存")}</button>
        </span>
      </div>
      {unstaged.length ? (
        <FileTree items={unstaged} mode={p.treeMode} selectedKey={p.selectedKey} onSelect={(f) => p.onFile(f as WipFile)} onContext={p.onFileMenu && ((f, x, y) => p.onFileMenu!(f as WipFile, x, y))}
          actions={(f) => (
            <>
              {(f as WipFile).resolved && <button className="icobtn unres" title={tr("取消解決（回到衝突）")} onClick={() => p.onUnresolve(f.path)}><IcUnresolve /></button>}
              <button className="icobtn" title={tr("捨棄變更")} onClick={() => p.onDiscard([f as WipFile])}><IcUndo /></button>
              <button className="icobtn" title={tr("暫存@@stage")} onClick={() => p.onStage([f.path])}><IcPlus /></button>
            </>
          )} />
      ) : <div className="empty">{tr("沒有未暫存的變更")}</div>}
      <div className="grp">
        {tr("已暫存 ({length})", { length: staged.length })}
        <span className="acts"><button className="btn" disabled={!staged.length || p.busy} onClick={() => p.onUnstage([])}>{tr("全部取消")}</button></span>
      </div>
      {staged.length ? (
        <FileTree items={staged} mode={p.treeMode} selectedKey={p.selectedKey} onSelect={(f) => p.onFile(f as WipFile)} onContext={p.onFileMenu && ((f, x, y) => p.onFileMenu!(f as WipFile, x, y))}
          actions={(f) => (
            <>
              {(f as WipFile).resolved && <button className="icobtn unres" title={tr("取消解決（回到衝突）")} onClick={() => p.onUnresolve(f.path)}><IcUnresolve /></button>}
              <button className="icobtn" title={tr("取消暫存")} onClick={() => p.onUnstage([f.path])}><IcMinus /></button>
            </>
          )} />
      ) : <div className="empty">{tr("把檔案暫存後才會納入提交")}</div>}

      <div className="commitbox">
        <input placeholder={tr("摘要（必填）")} value={p.summary} onChange={(e) => p.setSummary(e.target.value)} spellCheck={false}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && canCommit) p.onCommit(); }} />
        <div className={`len${p.summary.length > 72 ? " over" : ""}`}>{p.summary.length || ""}</div>
        <textarea placeholder={tr("描述")} value={p.description} onChange={(e) => p.setDescription(e.target.value)} spellCheck={false}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && canCommit) p.onCommit(); }} />
        <div className="foot">
          <label><input type="checkbox" checked={p.amend} onChange={(e) => p.setAmend(e.target.checked)} />{tr("修改上一個提交")}</label>
          <button className="btn pri" disabled={!canCommit} onClick={p.onCommit} title="Ctrl+Enter">
            {staged.length === 0 && unstaged.length > 0 && !p.amend ? tr("全部暫存並提交") : p.amend ? tr("修改提交") : tr("提交到 {v}", { v: p.headBranch ?? "HEAD" })}
          </button>
        </div>
      </div>
    </>
  );
}
