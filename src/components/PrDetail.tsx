import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { api, errText, type MergeWay, type PrDetail as Detail, type PrFile, type PrSummary, type PrThread, type ReviewKind } from "../api";
import { adoErrText } from "../accounts";
import { adoMergeState, VOTES } from "../ado";
import { parseDiff, type DiffLine } from "../diff";
import { lineLabel, placeThreads, rangeOf, threadChanged, threadCounts, type Side } from "../lineComments";
import {
  checkSummary, CK_ICON, duration, failedRunIds, isoRel, loadMergeWay, MERGE_WAYS, mergeState, prNum, reviewText,
  saveMergeWay, timeline, type PrAction, type PrView,
} from "../pr";
import type { Connected } from "../usePullRequests";
import { Avatar } from "./Avatar";
import { Md } from "./Markdown";
import { DiffView } from "./DiffView";
import { LineCompose, LineThread } from "./LineThread";
import { Menu } from "./ui";

type Tab = "conv" | "commits" | "checks" | "files";

/** Azure DevOps 投票成功後的提示 */
const VOTE_DONE: Record<number, string> = {
  [VOTES.approve]: "已核准", [VOTES.suggest]: "已核准（有建議）", [VOTES.wait]: "已投「等作者修改」",
  [VOTES.reject]: "已拒絕", [VOTES.none]: "已取消投票",
};

/** 留言串沒有留言就不顯示 */
const shown = (t: PrThread) => t.comments.length > 0;

interface Props {
  root: string;
  forge: Connected;
  pr: PrSummary;
  layout: PrView;
  active: boolean;
  busy: boolean;
  run: (label: string, fn: () => Promise<unknown>, ok?: string) => Promise<boolean>;
  /** PR 有變動，要重查清單 */
  onChanged: () => void;
  onCheckout: () => void;
  onResolve: () => void;
  /** 合併成功（問要不要刪遠端分支、擷取） */
  onMerged: () => void;
}

export function PrDetail({ root, forge, pr, layout, active, busy, run, onChanged, onCheckout, onResolve, onMerged }: Props) {
  const n = pr.number;
  const ado = pr.ado ?? null;
  const num = prNum(n, !!ado);
  const allowed = ado ? ado.mergeWays : forge.kind === "ok" ? forge.repo.mergeWays : [];
  const [tab, setTab] = useState<Tab>("conv");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [files, setFiles] = useState<PrFile[] | null>(null);
  const [openFile, setOpenFile] = useState<PrFile | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [filesErr, setFilesErr] = useState<string | null>(null);
  const [ver, setVer] = useState(0);
  const [text, setText] = useState("");
  const [wayState, setWayState] = useState<MergeWay>(() => loadMergeWay(allowed));
  // Azure DevOps 每個 PR 允許的方式可能不同：記住的不在清單裡就用預設
  const way = allowed.includes(wayState) ? wayState : loadMergeWay(allowed);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [voteMenu, setVoteMenu] = useState<{ x: number; y: number } | null>(null);
  const setWay = (w: MergeWay) => { setWayState(w); saveMergeWay(w); };
  // 逐行留言：正在新增的範圍（掛在 row 那一列底下）
  const [compose, setCompose] = useState<{ path: string; row: number; side: Side; start: number; end: number } | null>(null);
  // 從對話分頁點「在 <檔案> 第 <行> 行」跳過來，要捲到的串
  const [jumpTo, setJumpTo] = useState<number | null>(null);
  const diffRef = useRef<HTMLDivElement>(null);
  // Azure DevOps 的錯誤碼轉白話
  const say = (e: unknown) => (ado ? adoErrText(errText(e)) : errText(e));

  // 換 PR 時回到對話分頁
  useEffect(() => { setTab("conv"); setDetail(null); setFiles(null); setFilesErr(null); setOpenFile(null); setText(""); setCompose(null); setJumpTo(null); }, [n]);
  useEffect(() => setCompose(null), [openFile]);
  useEffect(() => {
    let live = true;
    setErr(null);
    api.prDetail(root, n).then((d) => live && setDetail(d)).catch((e) => live && setErr(say(e)));
    return () => { live = false; };
  }, [root, n, pr.updatedAt, ver]); // eslint-disable-line react-hooks/exhaustive-deps
  // Azure DevOps 在對話分頁也要差異，才能判斷逐行留言的程式是否已變更；每個 PR head 只查一次
  // GitHub 照舊：在檔案分頁、PR 更新或有動作後才查
  const filesKey = ado ? `ado:${ado.sourceCommit}` : `${tab}|${pr.updatedAt}|${ver}`;
  useEffect(() => {
    if (tab !== "files" && !ado) return;
    let live = true;
    setFilesErr(null);
    api.prFiles(root, n).then((f) => {
      if (!live) return;
      setFiles(f);
      // 有新提交時換成新的差異（行號要和留言串對得上）
      if (ado) setOpenFile((o) => (o ? f.find((x) => x.path === o.path && x.patch !== o.patch) ?? o : o));
    }).catch((e) => live && setFilesErr(say(e)));
    return () => { live = false; };
  }, [root, n, filesKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // 跳到指定的串：差異是非同步載入的，等它出現再捲過去
  useEffect(() => {
    if (jumpTo === null || !openFile) return;
    let tries = 0, raf = 0;
    const seek = () => {
      const el = diffRef.current?.querySelector(`[data-th="${jumpTo}"]`);
      if (el) { el.scrollIntoView({ block: "center" }); setJumpTo(null); return; }
      if (++tries < 30) raf = requestAnimationFrame(seek); else setJumpTo(null);
    };
    raf = requestAnimationFrame(seek);
    return () => cancelAnimationFrame(raf);
  }, [jumpTo, openFile]);

  // 各檔目前差異的列；索引和 DiffView 的列索引一致（同一份 patch 文字）
  const parsed = useMemo(() => {
    const m = new Map<string, DiffLine[] | null>();
    if (ado) for (const f of files ?? []) m.set(f.path, f.patch === null ? null : parseDiff(f.patch));
    return m;
  }, [files, !!ado]); // eslint-disable-line react-hooks/exhaustive-deps
  // 給 threadChanged：檔案清單還沒到當成「無從判斷」，不在清單裡是 undefined
  const linesOf = (path: string) => (!files ? null : parsed.has(path) ? parsed.get(path)! : undefined);
  const threads = useMemo(() => (detail?.threads ?? []).filter(shown), [detail]);
  const counts = useMemo(() => threadCounts(threads), [threads]);
  const loadOpen = useMemo(() => {
    const patch = openFile?.patch ?? "";
    return () => Promise.resolve({ text: patch, binary: false, truncated: false });
  }, [openFile]);

  const act = async (label: string, fn: () => Promise<unknown>, ok?: string) => {
    const done = await run(label, fn, ok);
    setVer((v) => v + 1);
    onChanged();
    return done;
  };
  const onAction = (a: PrAction | "merge") => {
    if (a === "merge") {
      const merge = ado ? () => api.prMerge(root, n, way, false, ado.sourceCommit) : () => api.prMerge(root, n, way, false);
      return act("pr-merge", merge, `已合併 ${num}`).then((ok) => ok && onMerged());
    }
    if (a === "auto") return act("pr-auto", () => api.prMerge(root, n, way, true), `#${n} 會在檢查通過後自動合併`);
    if (a === "disableAuto") return act("pr-auto", () => api.prDisableAuto(root, n), "已取消自動合併");
    if (a === "ready") return act("pr-ready", () => api.prReady(root, n), `${num} 已標成可審查`);
    if (a === "update") return act("pr-update", () => api.prUpdateBranch(root, n), `已把 ${pr.base} 合進 ${pr.head}`);
    if (a === "resolve") return onResolve();
  };
  const send = (kind: ReviewKind | "plain") => {
    const body = text.trim();
    const fn = kind === "plain" ? () => api.prComment(root, n, body) : () => api.prReview(root, n, kind, body);
    const ok = kind === "approve" ? "已核准" : kind === "request-changes" ? "已要求修改" : "已留言";
    act("pr-review", fn, ok).then((done) => done && setText(""));
  };
  // 留言串的動作：失敗時丟出，讓留言框保留文字
  const must = async (label: string, fn: () => Promise<unknown>, ok: string) => {
    if (!(await act(label, fn, ok))) throw new Error(label);
  };
  const reply = (t: PrThread) => (body: string) => must("pr-thread", () => api.prThreadReply(root, n, t.id, body), "已回覆");
  const toggle = (t: PrThread) => () => {
    const res = t.status === "resolved";
    act("pr-thread", () => api.prThreadStatus(root, n, t.id, !res), res ? "已改回進行中" : "已標為已解決");
  };
  const vote = (v: number) => {
    if (ado && ado.myVote === v) return;
    act("pr-vote", () => api.prVote(root, n, v), VOTE_DONE[v]);
  };
  const openPath = (path: string, thread?: number) => {
    const f = files?.find((x) => x.path === path);
    if (!f) return;
    setTab("files"); setOpenFile(f);
    if (thread !== undefined) setJumpTo(thread);
  };

  const ast = ado ? adoMergeState(pr) : null;
  const st = ast ?? mergeState(pr, forge.kind === "ok" ? forge.repo : { autoMerge: false });
  const cs = checkSummary(pr.checks);
  const ways = MERGE_WAYS.filter((w) => allowed.includes(w.id));
  const mine = pr.viewerIsAuthor;
  const failed = detail ? failedRunIds(detail.checks) : [];

  const mergeBox = (
    <div className={`mergebox${layout === "B" ? " vertical" : ""}`}>
      <span className={`ck ${cs.state}`} style={{ fontSize: 16 }}>{CK_ICON[cs.state] || "○"}</span>
      <div className="sum"><b>{st.title}</b><small><span className="bref">{pr.head}</span> → <span className="bref">{pr.base}</span></small></div>
      <div className="sp">
        {st.actions.includes("ready") && <button className="btn sm" disabled={busy} onClick={() => onAction("ready")}>標成可審查</button>}
        {st.actions.includes("update") && <button className="btn sm" disabled={busy} onClick={() => onAction("update")}>更新分支</button>}
        {st.actions.includes("resolve") && <button className="btn sm" disabled={busy} onClick={() => onAction("resolve")}>在本機解決</button>}
        {st.actions.includes("disableAuto") && <button className="btn sm" disabled={busy} onClick={() => onAction("disableAuto")}>取消自動合併</button>}
        {st.actions.includes("auto") && <button className="btn sm" disabled={busy} onClick={() => onAction("auto")}>檢查通過後自動合併</button>}
        <span className="split">
          <button className="btn ok sm" disabled={busy || !st.actions.includes("merge")} onClick={() => onAction("merge")}>
            {MERGE_WAYS.find((w) => w.id === way)?.label}
          </button>
          <button className="btn ok sm" disabled={busy || ways.length < 2} title="合併方式"
            onClick={(e) => setMenu({ x: e.clientX - 240, y: e.clientY + 10 })}>▾</button>
        </span>
      </div>
      {ast && (ast.items.length > 0 || ast.warn) && (
        <div className="pr-mitems">
          {ast.items.map((it, i) => (
            <span key={i} className={`ck ${it.state}`}>{CK_ICON[it.state]} <span className="pr-mtx">{it.text}{it.optional ? "（選用）" : ""}</span></span>
          ))}
          {ast.warn && <span className="pr-mwarn">{ast.warn}</span>}
        </div>
      )}
      {menu && <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)}
        items={ways.map((w) => ({ label: <span className="way">{w.label}<small>{w.hint}</small></span>, on: w.id === way, onClick: () => setWay(w.id) }))} />}
    </div>
  );

  const myVote = ado?.myVote ?? 0;
  const voted = (v: number) => (myVote === v ? " voted" : "");
  const adoReviewBox = (
    <div className="review">
      <textarea value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} placeholder="寫下留言…" />
      <div className="acts">
        <button className="btn sm ghost" onClick={() => openUrl(pr.url).catch(() => {})}>在瀏覽器開啟 ↗</button>
        <button className="btn sm ghost" disabled={busy} onClick={onCheckout}>在本機取出</button>
        <span style={{ flex: 1 }} />
        <button className="btn sm" disabled={busy || !text.trim()} onClick={() => send("plain")}>留言</button>
        {!mine && <>
          <button className={`btn sm${voted(VOTES.wait)}`} disabled={busy} onClick={() => vote(VOTES.wait)}>等作者修改</button>
          <button className={`btn sm pri${voted(VOTES.approve)}`} disabled={busy} onClick={() => vote(VOTES.approve)}>核准</button>
          <button className={`btn sm${myVote === VOTES.suggest || myVote === VOTES.reject ? " voted" : ""}`} disabled={busy} title="其他投票"
            onClick={(e) => setVoteMenu({ x: e.clientX - 160, y: e.clientY + 10 })}>
            {myVote === VOTES.suggest ? "核准但有建議" : myVote === VOTES.reject ? "已拒絕" : "更多"} ▾</button>
        </>}
      </div>
      {voteMenu && <Menu x={voteMenu.x} y={voteMenu.y} onClose={() => setVoteMenu(null)} items={[
        { label: "核准但有建議", on: myVote === VOTES.suggest, onClick: () => vote(VOTES.suggest) },
        { label: "拒絕", on: myVote === VOTES.reject, danger: true, onClick: () => vote(VOTES.reject) },
        { sep: true },
        { label: "取消投票", disabled: myVote === VOTES.none ? "還沒投票" : undefined, onClick: () => vote(VOTES.none) },
      ]} />}
    </div>
  );

  const reviewBox = ado ? adoReviewBox : (
    <div className="review">
      <textarea value={text} onChange={(e) => setText(e.target.value)} spellCheck={false}
        placeholder={mine ? "留言…（自己的 PR 不能核准）" : "寫下留言或審查意見…"} />
      <div className="acts">
        <button className="btn sm ghost" onClick={() => openUrl(pr.url).catch(() => {})}>在 GitHub 開啟 ↗</button>
        <button className="btn sm ghost" disabled={busy} onClick={onCheckout}>在本機取出</button>
        <span style={{ flex: 1 }} />
        <button className="btn sm" disabled={busy || !text.trim()} onClick={() => send("plain")}>留言</button>
        {!mine && <>
          <button className="btn sm" disabled={busy || !text.trim()} onClick={() => send("request-changes")}>要求修改</button>
          <button className="btn sm pri" disabled={busy} onClick={() => send("approve")}>核准</button>
        </>}
      </div>
    </div>
  );

  // 留言串沒有留言的不顯示（timeline 本身不過濾）
  const items = detail ? timeline(detail).filter((it) => (it.kind !== "thread" && it.kind !== "event") || shown(it.t)) : [];
  // B、C 版夠寬：檔案分頁左邊放清單、右邊放差異（小樣 A）
  const wide = layout !== "A";

  const fileRow = (f: PrFile) => {
    const c = counts.get(f.path);
    return (
      <div key={f.path} className={`li click${openFile?.path === f.path ? " on" : ""}`} onClick={() => setOpenFile(f)}>
        <span className={`fst ${f.status}`}>●</span><span className="grow path">{f.path}</span>
        {c !== undefined && <span className="pr-tc" title={`${c} 個留言串`}>{c}</span>}
        {!wide && <span className="sha"><span className="add">+{f.additions}</span> <span className="del">−{f.deletions}</span></span>}
      </div>
    );
  };
  // 差異下方的留言串與新留言框；列索引對應 parseDiff(openFile.patch)
  const inlineFor = (f: PrFile, lines: DiffLine[]) => {
    const { at } = placeThreads(lines, threads, f.path);
    const rows = new Map<number, ReactNode>();
    for (const [row, ts] of at) rows.set(row, <div className="lc-stack">{ts.map((t) => (
      <div key={t.id} data-th={t.id}><LineThread thread={t} busy={busy} onReply={reply(t)} onToggle={toggle(t)} /></div>
    ))}</div>);
    if (compose?.path === f.path) {
      const c = compose;
      const node = (
        <LineCompose label={`${c.side === "old" ? "舊版" : ""}${lineLabel(c.start, c.end)}`} busy={busy} onCancel={() => setCompose(null)}
          onSubmit={async (body) => {
            await must("pr-line", () => api.prLineComment(root, n, f.path, c.side, c.start, c.end, body), "已留言");
            setCompose(null);
          }} />
      );
      const had = rows.get(c.row);
      rows.set(c.row, had ? <div className="lc-stack">{had}{node}</div> : node);
    }
    return {
      rows,
      onPlus: (picked: number[]) => {
        const r = rangeOf(picked.map((i) => lines[i]));
        if (r) setCompose({ path: f.path, row: picked[picked.length - 1], ...r });
      },
    };
  };
  const adoDiff = (f: PrFile) => {
    const lines = parsed.get(f.path);
    return (
      <div className="pr-diff" ref={diffRef}>
        {f.patch === null || !lines
          ? <div className="empty">檔案太大或是二進位檔，請在瀏覽器看。<button className="btn sm ghost" onClick={() => setOpenFile(null)}>返回</button></div>
          : <DiffView active={active} path={f.path} label={num} onClose={() => setOpenFile(null)} load={loadOpen} inline={inlineFor(f, lines)} />}
      </div>
    );
  };
  const adoFiles = () => {
    if (!files) return <div className="empty">{filesErr ?? "載入中…"}</div>;
    if (!wide) return openFile ? adoDiff(openFile) : <div className="card list">{files.map(fileRow)}</div>;
    return (
      <div className="pr-fsplit">
        <div className="pr-flist card list">{files.map(fileRow)}</div>
        {openFile ? adoDiff(openFile) : <div className="empty">從左邊選一個檔案</div>}
      </div>
    );
  };

  const body = (() => {
    if (err && !detail) return <div className="empty">{err}</div>;
    if (!detail) return <div className="empty">載入中…</div>;
    if (tab === "conv") return <>
      <div className="card"><div className="ch"><Avatar p={pr.author} /><b>{pr.author.login}</b> 開啟於 {isoRel(detail.createdAt)}</div>
        <div className="cb">{detail.body.trim() ? <Md text={detail.body} /> : <span className="muted">沒有說明</span>}</div></div>
      {items.map((it, i) =>
        it.kind === "event" ? (
          <div key={i} className="ev"><Avatar p={it.t.comments[0].author} /><span className="pr-evtx">{it.t.comments[0].body}</span> · {isoRel(it.at)}</div>
        ) : it.kind === "thread" ? (
          <div key={i} className="pr-conv-th">
            {it.t.path && (
              <div className="pr-th-at">
                在 <span className={`bref${files?.some((f) => f.path === it.t.path) ? " pr-jump" : ""}`} title="到檔案分頁看這一段"
                  onClick={() => openPath(it.t.path!, it.t.id)}>{it.t.path}</span>
                {it.t.start !== null && it.t.end !== null && ` ${it.t.side === "old" ? "舊版" : ""}${lineLabel(it.t.start, it.t.end)}`}
                {threadChanged(it.t, linesOf(it.t.path)) && <span className="pr-stale">這段程式已變更</span>}
              </div>
            )}
            <LineThread thread={it.t} busy={busy} onReply={reply(it.t)} onToggle={toggle(it.t)} />
          </div>
        ) : it.kind === "comment" ? (
          <div key={i} className="card"><div className="ch"><Avatar p={it.c.author} /><b>{it.c.author.login}</b> 留言 · {isoRel(it.at)}</div><div className="cb"><Md text={it.c.body} /></div></div>
        ) : it.kind === "inline" ? (
          <div key={i} className="card"><div className="ch"><Avatar p={it.c.author} /><b>{it.c.author.login}</b> 在 <span className="bref">{it.c.path}</span>{it.c.line ? ` 第 ${it.c.line} 行` : ""}留言 · {isoRel(it.at)}</div><div className="cb"><Md text={it.c.body} /></div></div>
        ) : it.r.body.trim() ? (
          <div key={i} className={`card rv-${it.r.state}`}><div className="ch"><Avatar p={it.r.author} /><b>{it.r.author.login}</b> {reviewText(it.r.state)} · {isoRel(it.at)}</div><div className="cb"><Md text={it.r.body} /></div></div>
        ) : (
          <div key={i} className={`ev rv-${it.r.state}`}><Avatar p={it.r.author} /><b>{it.r.author.login}</b> {reviewText(it.r.state)} · {isoRel(it.at)}</div>
        ))}
    </>;
    if (tab === "commits") return (
      <div className="card list">{detail.commits.map((c) => (
        <div key={c.oid} className="li"><Avatar p={c.author} /><span className="grow">{c.headline}</span><span className="sha">{c.oid.slice(0, 7)}</span></div>
      ))}</div>
    );
    if (tab === "checks" && ast) return ast.items.length === 0 ? <div className="empty">這個 PR 沒有原則或建置</div> : (
      <div className="card list">{ast.items.map((it, i) => (
        <div key={i} className="li">
          <span className={`ck ${it.state}`}>{CK_ICON[it.state]}</span>
          <div className="grow"><div className="nm">{it.text}</div>
            <div className="sub">{it.state === "bad" ? "沒通過" : it.state === "run" ? "執行中…" : "通過"}{it.optional ? " · 選用" : " · 必要"}</div></div>
          {it.url && <button className="btn sm ghost" title="在瀏覽器看記錄" onClick={() => openUrl(it.url!).catch(() => {})}>記錄 ↗</button>}
        </div>
      ))}</div>
    );
    if (tab === "checks") return <>
      {detail.checks.length === 0 ? <div className="empty">這個 PR 沒有檢查</div> : (
        <div className="card list">{detail.checks.map((c, i) => (
          <div key={i} className="li">
            <span className={`ck ${c.state}`}>{CK_ICON[c.state]}</span>
            <div className="grow"><div className="nm">{c.name}</div>
              <div className="sub">{c.state === "bad" ? "失敗" : c.state === "run" ? "執行中…" : c.state === "skip" ? "略過" : "成功"}</div></div>
            <span className="sub">{duration(c.startedAt, c.completedAt)}</span>
            {c.url && <button className="btn sm ghost" onClick={() => openUrl(c.url!).catch(() => {})}>記錄 ↗</button>}
          </div>
        ))}</div>
      )}
      {failed.length > 0 && <div><button className="btn sm" disabled={busy}
        onClick={() => act("pr-rerun", () => api.prRerunFailed(root, failed), "已重新執行失敗的檢查")}>重新執行失敗的檢查</button></div>}
    </>;
    // 檔案
    if (ado) return adoFiles();
    if (openFile) return (
      <div className="pr-diff">
        {openFile.patch === null
          ? <div className="empty">檔案太大或是二進位檔，請在 GitHub 看。<button className="btn sm ghost" onClick={() => setOpenFile(null)}>返回</button></div>
          : <DiffView active={active} path={openFile.path} label={`#${n}`} onClose={() => setOpenFile(null)}
              load={() => Promise.resolve({ text: openFile.patch!, binary: false, truncated: false })} />}
      </div>
    );
    if (!files) return <div className="empty">{filesErr ?? "載入中…"}</div>;
    return (
      <div className="card list">{files.map((f) => (
        <div key={f.path} className="li click" onClick={() => setOpenFile(f)}>
          <span className={`fst ${f.status}`}>●</span><span className="grow path">{f.path}</span>
          <span className="sha"><span className="add">+{f.additions}</span> <span className="del">−{f.deletions}</span></span>
        </div>
      ))}</div>
    );
  })();

  const tabs: [Tab, string, number | undefined][] = [
    ["conv", "對話", detail ? items.length : undefined],
    ["commits", "提交", detail?.commits.length],
    ["checks", "檢查", ast ? ast.items.length : detail?.checks.length],
    ["files", "檔案", files?.length],
  ];
  const main = (
    <div className="pd">
      <div className="pd-head">
        <div className="pd-title">{pr.title} <span className="num">{num}</span></div>
        <div className="pd-meta">
          <span className={`state${pr.isDraft ? " draft" : ""}`}>{pr.isDraft ? "草稿" : "開啟中"}</span>
          {ado && <span className="pr-prov">Azure DevOps</span>}
          <Avatar p={pr.author} /><span>{pr.author.login} 想把</span><span className="bref">{pr.head}</span><span>合併到</span><span className="bref">{pr.base}</span>
        </div>
        <div className="ptabs">{tabs.map(([k, label, c]) => (
          <span key={k} className={tab === k ? "on" : ""} onClick={() => { setTab(k); setOpenFile(null); }}>{label}{c !== undefined && <small>{c}</small>}</span>
        ))}</div>
      </div>
      <div className={`pd-body${tab === "files" && (openFile || (ado && wide)) ? " flush" : ""}`}>{body}</div>
      {layout !== "B" && <div className="pd-foot">{mergeBox}{reviewBox}</div>}
    </div>
  );
  if (layout !== "B") return main;
  return (
    <div className="pd-page">
      {main}
      <div className="pd-rail">
        {mergeBox}
        {reviewBox}
      </div>
    </div>
  );
}
