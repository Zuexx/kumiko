import { useEffect, useMemo, useState } from "react";
import { api, errText, type Stash, type StashFiles } from "../ipc/api";
import { stashLabel } from "../stash";
import { relTime } from "../themes";
import { FileTree, type FileItem } from "./FileTree";
import { IcStash } from "./icons";
import type { TreeMode } from "./Detail";
import { tr, trn } from "../i18n";

/** 點了暫存裡的某個檔案：hash 是看差異要用的提交（未追蹤檔在第三個父提交） */
export interface StashFile { key: string; path: string; origPath: string | null; status: string; hash: string }

export interface StashActs {
  onPop: (s: Stash) => void;
  onApply: (s: Stash) => void;
  onDrop: (s: Stash) => void;
}

export function useStashFiles(repo: string, sha: string | null) {
  const [files, setFiles] = useState<StashFiles | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setFiles(null); setErr(null);
    if (sha) api.stashFiles(repo, sha).then((f) => live && setFiles(f)).catch((e) => live && setErr(errText(e)));
    return () => { live = false; };
  }, [repo, sha]);
  return { files, err };
}

function lists(stash: Stash, f: StashFiles): { tracked: StashFile[]; untracked: StashFile[] } {
  return {
    tracked: f.tracked.map((c) => ({ key: c.path, path: c.path, origPath: c.origPath, status: c.status, hash: stash.hash })),
    untracked: f.untracked.map((p) => ({ key: `u:${p}`, path: p, origPath: null, status: "A", hash: f.untrackedHash ?? stash.hash })),
  };
}

function Files({ stash, files, treeMode, selectedKey, onFile, compact }: {
  stash: Stash; files: StashFiles; treeMode: TreeMode; selectedKey: string | null; onFile: (f: StashFile) => void; compact?: boolean;
}) {
  const { tracked, untracked } = useMemo(() => lists(stash, files), [stash, files]);
  const item = (f: StashFile): FileItem => ({ key: f.key, path: f.path, status: f.status, origPath: f.origPath });
  const tree = (l: StashFile[]) => (
    <FileTree items={l.map(item)} mode={compact ? "list" : treeMode} selectedKey={selectedKey}
      onSelect={(x) => onFile(l.find((f) => f.key === x.key)!)} />
  );
  return (
    <>
      {tracked.length > 0 && <>{!compact && <div className="ftool"><span>{tr("{length} 個檔案變更", { length: tracked.length })}</span></div>}{tree(tracked)}</>}
      {untracked.length > 0 && <><div className={compact ? "stash-grp" : "ftool"}><span>{tr("未追蹤的新檔 {length}", { length: untracked.length })}</span></div>{tree(untracked)}</>}
      {!tracked.length && !untracked.length && <div className="empty">{tr("這筆暫存沒有檔案變更")}</div>}
    </>
  );
}

const Buttons = ({ stash, busy, acts, small }: { stash: Stash; busy: boolean; acts: StashActs; small?: boolean }) => (
  <div className="stash-acts">
    <button className={`btn pri${small ? " sm" : ""}`} disabled={busy} onClick={() => acts.onPop(stash)} title={tr("套用後從暫存區移除")}>{tr("取出")}</button>
    <button className={`btn${small ? " sm" : ""}`} disabled={busy} onClick={() => acts.onApply(stash)} title={tr("套用到工作目錄，暫存區保留這筆")}>{tr("套用但保留")}</button>
    {!small && <span style={{ flex: 1 }} />}
    <button className={`btn danger${small ? " sm" : ""}`} disabled={busy} onClick={() => acts.onDrop(stash)}>{tr("刪除")}</button>
  </div>
);

/** A／B：右側像看提交一樣，上面按鈕、下面檔案清單 */
export function StashDetail({ repo, stash, treeMode, selectedKey, busy, acts, onFile, onJump, onCopy }: {
  repo: string; stash: Stash; treeMode: TreeMode; selectedKey: string | null; busy: boolean; acts: StashActs;
  onFile: (f: StashFile) => void; onJump: (hash: string) => void; onCopy: (text: string) => void;
}) {
  const { files, err } = useStashFiles(repo, stash.hash);
  const lb = stashLabel(stash.message);
  return (
    <>
      <div className="dsec stash-head">
        <div className="stash-k"><IcStash width={13} height={13} /> {tr("暫存 {name}", { name: stash.name })}</div>
        <div className="title">{lb.named ? lb.text : <span className="muted">{tr("（沒寫訊息）{text}", { text: lb.text })}</span>}</div>
        <div className="stash-meta">
          {tr("存入於 {time}", { time: relTime(stash.time) })}{lb.branch && <> · {trn("當時在 {branch}", { branch: <b>{lb.branch}</b> })}</>}
          {stash.base && <> {tr("的")} <code title={tr("跳到這個提交")} onClick={() => onJump(stash.base!)}>{stash.base.slice(0, 7)}</code></>}
          <br />{tr("編號")} <code title={tr("複製完整編號")} onClick={() => onCopy(stash.hash)}>{stash.hash.slice(0, 7)}</code>
        </div>
        <Buttons stash={stash} busy={busy} acts={acts} />
      </div>
      {err ? <div className="empty">{err}</div>
        : !files ? <div className="empty">{tr("載入中…")}</div>
        : <Files stash={stash} files={files} treeMode={treeMode} selectedKey={selectedKey} onFile={onFile} />}
    </>
  );
}

/** C：在側欄原地展開 */
export function StashInline({ repo, stash, selectedKey, busy, acts, onFile }: {
  repo: string; stash: Stash; selectedKey: string | null; busy: boolean; acts: StashActs; onFile: (f: StashFile) => void;
}) {
  const { files, err } = useStashFiles(repo, stash.hash);
  const lb = stashLabel(stash.message);
  return (
    <div className="stash-inline">
      <div className="stash-meta">{lb.branch ? tr("在 {branch} · ", { branch: lb.branch }) : ""}{stash.base?.slice(0, 7) ?? ""} · {relTime(stash.time)}</div>
      {err ? <div className="empty">{err}</div>
        : !files ? <div className="empty">{tr("載入中…")}</div>
        : <Files stash={stash} files={files} treeMode="list" selectedKey={selectedKey} onFile={onFile} compact />}
      <Buttons stash={stash} busy={busy} acts={acts} small />
    </div>
  );
}
