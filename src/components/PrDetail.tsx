import { useMemo, useState, type ReactNode } from "react";
import { useLoad } from "../hooks/useLoad";
import { openExternal } from "../ipc/native";
import { commands } from "../ipc/bindings";
import type { MergeWay, PrDetail as Detail, PrFile, PrSummary, PrThread, ReviewKind } from "../ipc/types";
import { adoErrText } from "../accounts";
import { adoMergeState, VOTES } from "../ado";
import { parseDiff, type DiffLine } from "../diff";
import { lineLabel, placeThreads, rangeOf, threadChanged, threadCounts, type Side } from "../lineComments";
import {
  checkSummary, CK_ICON, duration, failedRunIds, filesRefresh, isoRel, loadMergeWay, MERGE_WAYS, mergeState, reviewText,
  saveMergeWay, timeline, type PrAction, type PrView,
} from "../pr";
import { caps, prNum, prProvider } from "../prCaps";
import type { Connected } from "../hooks/usePullRequests";
import { Avatar } from "./Avatar";
import { Md } from "./Markdown";
import { DiffView } from "./DiffView";
import { LineCompose, LineThread } from "./LineThread";
import { Menu } from "./ui";
import { tr, trn } from "../i18n";
import { revealInScroller } from "../scroll";

type Tab = "conv" | "commits" | "checks" | "files";

const VOTE_DONE: Record<number, string> = {
  [VOTES.approve]: tr("已核准"), [VOTES.suggest]: tr("已核准（有建議）"), [VOTES.wait]: tr("已投「等作者修改」"),
  [VOTES.reject]: tr("已拒絕"), [VOTES.none]: tr("已取消投票"),
};

const shown = (t: PrThread) => t.comments.length > 0;

interface Props {
  root: string;
  forge: Connected;
  pr: PrSummary;
  layout: PrView;
  active: boolean;
  busy: boolean;
  run: (label: string, fn: () => Promise<unknown>, ok?: string) => Promise<boolean>;
  onChanged: () => void;
  onCheckout: () => void;
  onResolve: () => void;
  onMerged: () => void;
}

export function PrDetail({ root, forge, pr, layout, active, busy, run, onChanged, onCheckout, onResolve, onMerged }: Props) {
  const n = pr.number;
  const ado = pr.ado ?? null;
  const gitlab = pr.gitlab ?? null;
  const provider = prProvider(pr);
  const cap = caps[provider];
  const num = prNum(n, provider);
  const allowed = ado ? ado.mergeWays : forge.kind === "ok" || forge.kind === "gitlab" ? forge.repo.mergeWays : [];
  const expectHead = ado ? ado.sourceCommit : gitlab ? gitlab.headSha : null;
  const [tab, setTab] = useState<Tab>("conv");
  const [openFile, setOpenFile] = useState<PrFile | null>(null);
  const [ver, setVer] = useState(0);
  const [text, setText] = useState("");
  const [wayState, setWayState] = useState<MergeWay>(() => loadMergeWay(allowed));
  const way = allowed.includes(wayState) ? wayState : loadMergeWay(allowed);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [voteMenu, setVoteMenu] = useState<{ x: number; y: number } | null>(null);
  const setWay = (w: MergeWay) => { setWayState(w); saveMergeWay(w); };
  const [compose, setCompose] = useState<{ path: string; row: number; side: Side; start: number; end: number } | null>(null);
  const [jumpTo, setJumpTo] = useState<string | null>(null);
  const show = (f: PrFile | null) => {
    if (f !== openFile) setCompose(null);
    setOpenFile(f);
    setJumpTo(null);
  };

  const detailLoad = useLoad(`${root}\n${n}`, () => commands.prDetail(root, n), { refresh: `${pr.updatedAt}\n${ver}` });
  const detail: Detail | null = detailLoad.data;
  const err = detailLoad.err !== null ? adoErrText(detailLoad.err) : null;

  const filesLoad = useLoad(cap.localDiff || tab === "files" ? `${root}\n${n}` : null, () => commands.prFiles(root, n),
    { refresh: filesRefresh(pr, ver) });
  const [files, setFiles] = useState<PrFile[] | null>(null);
  if (filesLoad.data && filesLoad.data !== files) {
    setFiles(filesLoad.data);
    const changed = cap.localDiff && openFile ? filesLoad.data.find((x) => x.path === openFile.path && x.patch !== openFile.patch) : undefined;
    if (changed) { setOpenFile(changed); setCompose(null); }
  }
  const filesErr = filesLoad.err !== null ? adoErrText(filesLoad.err) : null;

  const reveal = (el: HTMLDivElement | null) => {
    if (!el) return;
    revealInScroller(el, "center");
    setJumpTo(null);
  };

  const localDiff = cap.localDiff;
  const parsed = useMemo(() => {
    const m = new Map<string, DiffLine[] | null>();
    if (localDiff) for (const f of files ?? []) m.set(f.path, f.patch === null ? null : parseDiff(f.patch));
    return m;
  }, [files, localDiff]);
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
      return act("pr-merge", () => commands.prMerge(root, n, way, false, expectHead), tr("已合併 {num}", { num })).then((ok) => ok && onMerged());
    }
    if (a === "auto") {
      const ok = gitlab ? tr("{num} 會在 pipeline 成功後自動合併", { num }) : tr("#{n} 會在檢查通過後自動合併", { n });
      return act("pr-auto", () => commands.prMerge(root, n, way, true, gitlab ? gitlab.headSha : null), ok);
    }
    if (a === "browser") return openExternal(pr.url).catch(() => {});
    if (a === "disableAuto") return act("pr-auto", () => commands.prDisableAuto(root, n), tr("已取消自動合併"));
    if (a === "ready") return act("pr-ready", () => commands.prReady(root, n), tr("{num} 已標成可審查", { num }));
    if (a === "update") {
      const ok = gitlab ? tr("已請 GitLab 把 {head} rebase 到 {base}", { base: pr.base, head: pr.head }) : tr("已把 {base} 合進 {head}", { base: pr.base, head: pr.head });
      return act("pr-update", () => commands.prUpdateBranch(root, n), ok);
    }
    if (a === "resolve") return onResolve();
  };
  const send = (kind: ReviewKind | "plain") => {
    const body = text.trim();
    const fn = kind === "plain" ? () => commands.prComment(root, n, body) : () => commands.prReview(root, n, kind, body, gitlab ? gitlab.headSha : null);
    const ok = kind === "approve" ? tr("已核准") : kind === "request-changes" ? tr("已要求修改") : tr("已留言");
    act("pr-review", fn, ok).then((done) => done && setText(""));
  };
  const must = async (label: string, fn: () => Promise<unknown>, ok: string) => {
    if (!(await act(label, fn, ok))) throw new Error(label);
  };
  const reply = (t: PrThread) => (body: string) => must("pr-thread", () => commands.prThreadReply(root, n, t.id, body), tr("已回覆"));
  const toggle = (t: PrThread) => () => {
    const res = t.status === "resolved";
    act("pr-thread", () => commands.prThreadStatus(root, n, t.id, !res), res ? tr("已改回進行中") : tr("已標為已解決"));
  };
  const vote = (v: number) => {
    if (ado?.myVote === v) return;
    act("pr-vote", () => commands.prVote(root, n, v), VOTE_DONE[v]);
  };
  const openPath = (path: string, thread?: string) => {
    const f = files?.find((x) => x.path === path);
    if (!f) return;
    setTab("files"); show(f);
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
        {st.actions.includes("ready") && <button className="btn sm" disabled={busy} onClick={() => onAction("ready")}>{tr("標成可審查")}</button>}
        {st.actions.includes("update") && <button className="btn sm" disabled={busy} onClick={() => onAction("update")}>{tr("更新分支")}</button>}
        {st.actions.includes("resolve") && <button className="btn sm" disabled={busy} onClick={() => onAction("resolve")}>{tr("在本機解決")}</button>}
        {st.actions.includes("browser") && <button className="btn sm" onClick={() => onAction("browser")}>{tr("在瀏覽器開啟 ↗")}</button>}
        {st.actions.includes("disableAuto") && <button className="btn sm" disabled={busy} onClick={() => onAction("disableAuto")}>{tr("取消自動合併")}</button>}
        {st.actions.includes("auto") && <button className="btn sm" disabled={busy} onClick={() => onAction("auto")}>{gitlab ? tr("pipeline 成功後合併") : tr("檢查通過後自動合併")}</button>}
        <span className="btn-split">
          <button className="btn ok sm" disabled={busy || !st.actions.includes("merge")} onClick={() => onAction("merge")}>
            {MERGE_WAYS.find((w) => w.id === way)?.label}
          </button>
          <button className="btn ok sm" disabled={busy || ways.length < 2} title={tr("合併方式")}
            onClick={(e) => setMenu({ x: e.clientX - 240, y: e.clientY + 10 })}>▾</button>
        </span>
      </div>
      {ast && (ast.items.length > 0 || ast.warn) && (
        <div className="pr-mitems">
          {ast.items.map((it, i) => (
            <span key={i} className={`ck ${it.state}`}>{CK_ICON[it.state]} <span className="pr-mtx">{it.text}{it.optional ? tr("（選用）") : ""}</span></span>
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
      <textarea value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} placeholder={tr("寫下留言…")} />
      <div className="acts">
        <button className="btn sm ghost" onClick={() => openExternal(pr.url).catch(() => {})}>{tr("在瀏覽器開啟 ↗")}</button>
        <button className="btn sm ghost" disabled={busy} onClick={onCheckout}>{tr("在本機取出")}</button>
        <span style={{ flex: 1 }} />
        <button className="btn sm" disabled={busy || !text.trim()} onClick={() => send("plain")}>{tr("留言")}</button>
        {!mine && <>
          <button className={`btn sm${voted(VOTES.wait)}`} disabled={busy} onClick={() => vote(VOTES.wait)}>{tr("等作者修改")}</button>
          <button className={`btn sm pri${voted(VOTES.approve)}`} disabled={busy} onClick={() => vote(VOTES.approve)}>{tr("核准")}</button>
          <button className={`btn sm${myVote === VOTES.suggest || myVote === VOTES.reject ? " voted" : ""}`} disabled={busy} title={tr("其他投票")}
            onClick={(e) => setVoteMenu({ x: e.clientX - 160, y: e.clientY + 10 })}>
            {myVote === VOTES.suggest ? tr("核准但有建議") : myVote === VOTES.reject ? tr("已拒絕") : tr("更多")} ▾</button>
        </>}
      </div>
      {voteMenu && <Menu x={voteMenu.x} y={voteMenu.y} onClose={() => setVoteMenu(null)} items={[
        { label: tr("核准但有建議"), on: myVote === VOTES.suggest, onClick: () => vote(VOTES.suggest) },
        { label: tr("拒絕"), on: myVote === VOTES.reject, danger: true, onClick: () => vote(VOTES.reject) },
        { sep: true },
        { label: tr("取消投票"), disabled: myVote === VOTES.none ? tr("還沒投票") : undefined, onClick: () => vote(VOTES.none) },
      ]} />}
    </div>
  );

  const glReviewBox = (
    <div className="review">
      <textarea value={text} onChange={(e) => setText(e.target.value)} spellCheck={false}
        placeholder={mine ? tr("留言…（自己的 MR 不能核准）") : tr("寫下留言…")} />
      <div className="acts">
        <button className="btn sm ghost" onClick={() => openExternal(pr.url).catch(() => {})}>{tr("在瀏覽器開啟 ↗")}</button>
        <button className="btn sm ghost" disabled={busy} onClick={onCheckout}>{tr("在本機取出")}</button>
        <span style={{ flex: 1 }} />
        <button className="btn sm" disabled={busy || !text.trim()} onClick={() => send("plain")}>{tr("留言")}</button>
        {!mine && gitlab?.myApproved && <>
          <button className="btn sm" disabled={busy} onClick={() => act("pr-review", () => commands.prUnapprove(root, n), tr("已取消核准"))}>{tr("取消核准")}</button>
          <button className="btn sm pri voted" disabled>{tr("已核准")}</button>
        </>}
        {!mine && !gitlab?.myApproved && <button className="btn sm pri" disabled={busy} onClick={() => send("approve")}>{tr("核准")}</button>}
      </div>
    </div>
  );

  const reviewBox = cap.votes ? adoReviewBox : gitlab ? glReviewBox : (
    <div className="review">
      <textarea value={text} onChange={(e) => setText(e.target.value)} spellCheck={false}
        placeholder={mine ? tr("留言…（自己的 PR 不能核准）") : tr("寫下留言或審查意見…")} />
      <div className="acts">
        <button className="btn sm ghost" onClick={() => openExternal(pr.url).catch(() => {})}>{tr("在 GitHub 開啟 ↗")}</button>
        <button className="btn sm ghost" disabled={busy} onClick={onCheckout}>{tr("在本機取出")}</button>
        <span style={{ flex: 1 }} />
        <button className="btn sm" disabled={busy || !text.trim()} onClick={() => send("plain")}>{tr("留言")}</button>
        {!mine && <>
          <button className="btn sm" disabled={busy || !text.trim()} onClick={() => send("request-changes")}>{tr("要求修改")}</button>
          <button className="btn sm pri" disabled={busy} onClick={() => send("approve")}>{tr("核准")}</button>
        </>}
      </div>
    </div>
  );

  const items = detail ? timeline(detail).filter((it) => (it.kind !== "thread" && it.kind !== "event") || shown(it.t)) : [];
  const wide = layout !== "A";

  const fileRow = (f: PrFile) => {
    const c = counts.get(f.path);
    return (
      <div key={f.path} className={`li click${openFile?.path === f.path ? " on" : ""}`} onClick={() => show(f)}>
        <span className={`fst ${f.status}`}>●</span><span className="grow path">{f.path}</span>
        {c !== undefined && <span className="pr-tc" title={tr("{c} 個留言串", { c })}>{c}</span>}
        {!wide && <span className="sha"><span className="add">+{f.additions}</span> <span className="del">−{f.deletions}</span></span>}
      </div>
    );
  };
  const inlineFor = (f: PrFile, lines: DiffLine[]) => {
    const { at } = placeThreads(lines, threads, f.path);
    const rows = new Map<number, ReactNode>();
    for (const [row, ts] of at) rows.set(row, <div className="lc-stack">{ts.map((t) => (
      <div key={t.id} data-th={t.id} ref={t.id === jumpTo ? reveal : undefined}><LineThread thread={t} busy={busy} onReply={reply(t)} onToggle={toggle(t)} /></div>
    ))}</div>);
    if (compose?.path === f.path) {
      const c = compose;
      const node = (
        <LineCompose label={c.side === "old" ? tr("舊版{line}", { line: lineLabel(c.start, c.end) }) : lineLabel(c.start, c.end)} busy={busy} onCancel={() => setCompose(null)}
          onSubmit={async (body) => {
            await must("pr-line", () => commands.prLineComment(root, n, f.path, c.side, c.start, c.end, body), tr("已留言"));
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
      <div className="pr-diff">
        {f.patch === null || !lines
          ? <div className="empty">{tr("檔案太大或是二進位檔，請在瀏覽器看。")}<button className="btn sm ghost" onClick={() => show(null)}>{tr("返回")}</button></div>
          : <DiffView active={active} path={f.path} label={num} onClose={() => show(null)} load={loadOpen} inline={inlineFor(f, lines)} />}
      </div>
    );
  };
  const adoFiles = () => {
    if (!files) return <div className="empty">{filesErr ?? tr("載入中…")}</div>;
    if (!wide) return openFile ? adoDiff(openFile) : <div className="card list">{files.map(fileRow)}</div>;
    return (
      <div className="pr-fsplit">
        <div className="pr-flist card list">{files.map(fileRow)}</div>
        {openFile ? adoDiff(openFile) : <div className="empty">{tr("從左邊選一個檔案")}</div>}
      </div>
    );
  };

  const body = (() => {
    if (err && !detail) return <div className="empty">{err}</div>;
    if (!detail) return <div className="empty">{tr("載入中…")}</div>;
    if (tab === "conv") return <>
      <div className="card"><div className="ch"><Avatar p={pr.author} /><b>{pr.author.login}</b> {tr("開啟於 {time}", { time: isoRel(detail.createdAt) })}</div>
        <div className="cb">{detail.body.trim() ? <Md text={detail.body} /> : <span className="muted">{tr("沒有說明")}</span>}</div></div>
      {items.map((it, i) =>
        it.kind === "event" ? (
          <div key={i} className="ev"><Avatar p={it.t.comments[0].author} /><span className="pr-evtx">{it.t.comments[0].body}</span> · {isoRel(it.at)}</div>
        ) : it.kind === "thread" ? (
          <div key={i} className="pr-conv-th">
            {it.t.path && (
              <div className="pr-th-at">
                {tr("在")} <span className={`bref${files?.some((f) => f.path === it.t.path) ? " pr-jump" : ""}`} title={tr("到檔案分頁看這一段")}
                  onClick={() => openPath(it.t.path!, it.t.id)}>{it.t.path}</span>
                {it.t.start !== null && it.t.end !== null && " " + (it.t.side === "old" ? tr("舊版{line}", { line: lineLabel(it.t.start, it.t.end) }) : lineLabel(it.t.start, it.t.end))}
                {threadChanged(it.t, linesOf(it.t.path)) && <span className="pr-stale">{tr("這段程式已變更")}</span>}
              </div>
            )}
            <LineThread thread={it.t} busy={busy} onReply={reply(it.t)} onToggle={toggle(it.t)} />
          </div>
        ) : it.kind === "comment" ? (
          <div key={i} className="card"><div className="ch"><Avatar p={it.c.author} /><b>{it.c.author.login}</b> {tr("留言 · {time}", { time: isoRel(it.at) })}</div><div className="cb"><Md text={it.c.body} /></div></div>
        ) : it.kind === "inline" ? (
          <div key={i} className="card"><div className="ch"><Avatar p={it.c.author} /><b>{it.c.author.login}</b> {it.c.line
            ? trn("在 {path} 第 {line} 行留言 · {time}", { path: <span className="bref">{it.c.path}</span>, line: it.c.line, time: isoRel(it.at) })
            : trn("在 {path} 留言 · {time}", { path: <span className="bref">{it.c.path}</span>, time: isoRel(it.at) })}</div><div className="cb"><Md text={it.c.body} /></div></div>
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
    if (tab === "checks" && ast) return ast.items.length === 0 ? <div className="empty">{tr("這個 PR 沒有原則或建置")}</div> : (
      <div className="card list">{ast.items.map((it, i) => (
        <div key={i} className="li">
          <span className={`ck ${it.state}`}>{CK_ICON[it.state]}</span>
          <div className="grow"><div className="nm">{it.text}</div>
            <div className="sub">{it.state === "bad" ? tr("沒通過") : it.state === "run" ? tr("執行中…") : tr("通過")}{it.optional ? tr(" · 選用") : tr(" · 必要")}</div></div>
          {it.url && <button className="btn sm ghost" title={tr("在瀏覽器看記錄")} onClick={() => openExternal(it.url!).catch(() => {})}>{tr("記錄 ↗")}</button>}
        </div>
      ))}</div>
    );
    if (tab === "checks") return <>
      {detail.checks.length === 0 ? <div className="empty">{tr("這個 PR 沒有檢查")}</div> : (
        <div className="card list">{detail.checks.map((c, i) => (
          <div key={i} className="li">
            <span className={`ck ${c.state}`}>{CK_ICON[c.state]}</span>
            <div className="grow"><div className="nm">{c.name}</div>
              <div className="sub">{c.state === "bad" ? tr("失敗") : c.state === "run" ? tr("執行中…") : c.state === "skip" ? tr("略過") : tr("成功")}</div></div>
            <span className="sub">{duration(c.startedAt, c.completedAt)}</span>
            {c.url && <button className="btn sm ghost" onClick={() => openExternal(c.url!).catch(() => {})}>{tr("記錄 ↗")}</button>}
          </div>
        ))}</div>
      )}
      {failed.length > 0 && <div><button className="btn sm" disabled={busy}
        onClick={() => act("pr-rerun", () => commands.prRerunFailed(root, failed), tr("已重新執行失敗的檢查"))}>{tr("重新執行失敗的檢查")}</button></div>}
    </>;
    if (cap.lineComments) return adoFiles();
    if (openFile) return (
      <div className="pr-diff">
        {openFile.patch === null
          ? <div className="empty">{tr("檔案太大或是二進位檔，請在 GitHub 看。")}<button className="btn sm ghost" onClick={() => show(null)}>{tr("返回")}</button></div>
          : <DiffView active={active} path={openFile.path} label={num} onClose={() => show(null)}
              load={() => Promise.resolve({ text: openFile.patch!, binary: false, truncated: false })} />}
      </div>
    );
    if (!files) return <div className="empty">{filesErr ?? tr("載入中…")}</div>;
    return (
      <div className="card list">{files.map((f) => (
        <div key={f.path} className="li click" onClick={() => show(f)}>
          <span className={`fst ${f.status}`}>●</span><span className="grow path">{f.path}</span>
          <span className="sha"><span className="add">+{f.additions}</span> <span className="del">−{f.deletions}</span></span>
        </div>
      ))}</div>
    );
  })();

  const tabs: [Tab, string, number | undefined][] = [
    ["conv", tr("對話"), detail ? items.length : undefined],
    ["commits", tr("提交"), detail?.commits.length],
    ["checks", tr("檢查"), ast ? ast.items.length : detail?.checks.length],
    ["files", tr("檔案"), files?.length],
  ];
  const main = (
    <div className="pd">
      <div className="pd-head">
        <div className="pd-title">{pr.title} <span className="num">{num}</span></div>
        <div className="pd-meta">
          <span className={`state${pr.isDraft ? " draft" : ""}`}>{pr.isDraft ? tr("草稿") : tr("開啟中")}</span>
          {provider !== "github" && <span className="pr-prov">{cap.name}</span>}
          <Avatar p={pr.author} /><span>{tr("{login} 想把", { login: pr.author.login })}</span><span className="bref">{pr.head}</span><span>{tr("合併到")}</span><span className="bref">{pr.base}</span>
        </div>
        <div className="ptabs">{tabs.map(([k, label, c]) => (
          <span key={k} className={tab === k ? "on" : ""} onClick={() => { setTab(k); show(null); }}>{label}{c !== undefined && <small>{c}</small>}</span>
        ))}</div>
      </div>
      <div className={`pd-body${tab === "files" && (openFile || (cap.localDiff && wide)) ? " flush" : ""}`}>{body}</div>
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
