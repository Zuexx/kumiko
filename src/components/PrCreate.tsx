import { useMemo, useState } from "react";
import { commands } from "../ipc/bindings";
import type { LocalCommit, PersonHit, PrSummary, Refs } from "../ipc/types";
import { useDebouncedLoad } from "../hooks/useDebounced";
import { useLoad } from "../hooks/useLoad";
import { adoErrText } from "../accounts";
import { defaultTitle, needsPush } from "../pr";
import { caps, connectedProvider, prNum } from "../prCaps";
import type { Connected } from "../hooks/usePullRequests";
import { tr } from "../i18n";

interface Props {
  root: string;
  forge: Connected;
  refs: Refs;
  initialHead: string | null;
  existing: (head: string) => PrSummary | undefined;
  busy: boolean;
  run: (label: string, fn: () => Promise<unknown>, ok?: string) => Promise<boolean>;
  onCreated: (n: number) => void;
  onCancel: () => void;
}

export function PrCreate({ root, forge, refs, initialHead, existing, busy, run, onCreated, onCancel }: Props) {
  const repo = forge.repo;
  const provider = connectedProvider(forge);
  const cap = caps[provider];
  const locals = refs.refs.filter((r) => r.kind === "local").map((r) => r.name).sort();
  const remote = refs.remotes.includes("origin") ? "origin" : refs.remotes[0];
  const bases = useMemo(() => {
    const names = refs.refs.filter((r) => r.kind === "remote" && r.remote === remote).map((r) => r.name.slice(remote.length + 1)).filter((n) => n !== "HEAD");
    return [...new Set([repo.defaultBranch, ...names])].sort();
  }, [refs, remote, repo.defaultBranch]);

  const [head, setHead] = useState(initialHead ?? refs.headBranch ?? locals[0] ?? "");
  const [base, setBase] = useState(repo.defaultBranch);
  const [title, setTitle] = useState("");
  const [titleTouched, setTitleTouched] = useState(false);
  const [bodyEdit, setBodyEdit] = useState<string | null>(null);
  const template = useLoad(root, () => commands.prTemplate(root)).data;
  const body = bodyEdit ?? template ?? "";
  const [draft, setDraft] = useState(false);
  const range = head && base ? `${root}\n${base}\n${head}` : null;
  const commitsLoad = useLoad(range, () => commands.prCommitsLocal(root, base, head));
  const commits = commitsLoad.data;
  const err = commitsLoad.err;
  const [titledFrom, setTitledFrom] = useState<LocalCommit[] | null>(null);
  if (commits && commits !== titledFrom) {
    setTitledFrom(commits);
    if (!titleTouched) setTitle(defaultTitle(commits.map((x) => x.subject), head));
  }
  const [reviewers, setReviewers] = useState<PersonHit[]>([]);
  const [q, setQ] = useState("");
  const query = q.trim();
  const people = useDebouncedLoad(cap.reviewerSearch && query ? `${root}\n${query}` : null, 300, () => commands.prSearchPeople(root, query));
  const hits = people.data;
  const hitErr = people.err !== null ? adoErrText(people.err) : null;
  const pick = (h: PersonHit) => {
    setReviewers((l) => (l.some((x) => x.id === h.id) ? l : [...l, h]));
    setQ("");
  };

  const headRef = refs.refs.find((r) => r.kind === "local" && r.name === head);
  const push = needsPush(headRef);
  const dup = existing(head);
  const problem = !head ? tr("選一個來源分支")
    : head === base ? tr("來源和目標是同一個分支")
    : dup ? tr("這個分支已經有 {v}", { v: prNum(dup.number, provider) })
    : commits && commits.length === 0 ? tr("{head} 沒有 {base} 以外的新提交", { head, base })
    : !title.trim() ? tr("填寫標題") : null;

  const create = () => {
    let n = 0;
    run("pr-create", async () => { n = await commands.prCreate(root, head, base, title.trim(), body, draft, push, reviewers.map((r) => r.id)); }, undefined)
      .then((ok) => { if (ok && n) onCreated(n); });
  };

  return (
    <div className="pd">
      <div className="pd-head"><div className="pd-title">{tr("開新 PR")}</div></div>
      <div className="pd-body">
        <div className="form">
          <div className="flow">
            <select value={head} onChange={(e) => setHead(e.target.value)}>{locals.map((b) => <option key={b}>{b}</option>)}</select>
            <span className="arrow">{tr("→ 合併到 →")}</span>
            <select value={base} onChange={(e) => setBase(e.target.value)}>{bases.map((b) => <option key={b}>{b}</option>)}</select>
          </div>
          {push && head && <div className="note">{tr("分支還沒推送到 {host}（或有新提交沒推送），建立時會先推送到 {remote}/{head}。", { host: cap.name, remote, head })}</div>}
          <label><div className="lbl">{tr("標題")}</div>
            <input type="text" value={title} spellCheck={false} onChange={(e) => { setTitle(e.target.value); setTitleTouched(true); }} /></label>
          <label><div className="lbl">{tr("說明")}</div>
            <textarea value={body} spellCheck={false} onChange={(e) => setBodyEdit(e.target.value)} placeholder={tr("說明這個 PR 改了什麼（可用 Markdown）")} /></label>
          {cap.reviewerSearch && (
            <div className="pc-rvw">
              <div className="lbl">{tr("審查者")}</div>
              {reviewers.length > 0 && <div className="pc-chips">{reviewers.map((r) => (
                <span key={r.id} className="pc-chip" title={r.email}>{r.name}
                  <button title={tr("移除")} onClick={() => setReviewers((l) => l.filter((x) => x.id !== r.id))}>×</button></span>
              ))}</div>}
              <input type="text" value={q} spellCheck={false} placeholder={tr("輸入名字或 email 搜尋")}
                onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setQ(""); } }} />
              {q.trim() && (
                <div className="pc-hits">
                  {hitErr ? <div className="pc-hit sub">{hitErr}</div>
                    : !hits ? <div className="pc-hit sub">{tr("搜尋中…")}</div>
                    : hits.length === 0 ? <div className="pc-hit sub">{tr("找不到符合的人")}</div>
                    : hits.map((h) => (
                      <div key={h.id} className="pc-hit click" onClick={() => pick(h)}>
                        <b>{h.name}</b><small>{h.email}</small>
                      </div>
                    ))}
                </div>
              )}
            </div>
          )}
          <label className="opt"><input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} />
            <span>{tr("建成草稿")}<small>{tr("還沒準備好讓人審查")}</small></span></label>
          <div>
            <div className="lbl">{tr("會包含的提交")}{commits ? tr("（{length}）", { length: commits.length }) : ""}</div>
            {err ? <div className="empty">{err}</div> : !commits ? <div className="empty">{tr("計算中…")}</div> : (
              <div className="card list">{commits.slice(0, 50).map((c) => (
                <div key={c.hash} className="li"><span className="grow">{c.subject}</span><span className="sha">{c.hash.slice(0, 7)}</span></div>
              ))}{commits.length > 50 && <div className="li sub">{tr("還有 {n} 個…", { n: commits.length - 50 })}</div>}</div>
            )}
          </div>
        </div>
      </div>
      <div className="pd-foot">
        <div className="review"><div className="acts">
          <button className="btn sm ghost" onClick={onCancel}>{tr("取消")}</button>
          <span style={{ flex: 1 }} />
          {problem && <span className="sub">{problem}</span>}
          <button className="btn sm pri" disabled={busy || !!problem} onClick={create}>{push ? tr("推送並建立 PR") : tr("建立 PR")}</button>
        </div></div>
      </div>
    </div>
  );
}
