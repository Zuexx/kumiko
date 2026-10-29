import { useEffect, useMemo, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { api, errText, type GhRepo, type MergeWay, type PrDetail as Detail, type PrFile, type PrSummary, type ReviewKind } from "../api";
import { renderMarkdown } from "../markdown";
import {
  checkSummary, CK_ICON, duration, failedRunIds, isoRel, loadMergeWay, MERGE_WAYS, mergeState, reviewText,
  saveMergeWay, timeline, type PrAction, type PrView,
} from "../pr";
import { Avatar } from "./Avatar";
import { DiffView } from "./DiffView";
import { Menu } from "./ui";

type Tab = "conv" | "commits" | "checks" | "files";

interface Props {
  root: string;
  repo: GhRepo;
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

function Md({ text }: { text: string }) {
  const html = useMemo(() => renderMarkdown(text), [text]);
  return (
    <div className="md" dangerouslySetInnerHTML={{ __html: html }}
      onClick={(e) => {
        const a = (e.target as HTMLElement).closest("a");
        if (a?.href) { e.preventDefault(); openUrl(a.href).catch(() => {}); }
      }} />
  );
}

export function PrDetail({ root, repo, pr, layout, active, busy, run, onChanged, onCheckout, onResolve, onMerged }: Props) {
  const n = pr.number;
  const [tab, setTab] = useState<Tab>("conv");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [files, setFiles] = useState<PrFile[] | null>(null);
  const [openFile, setOpenFile] = useState<PrFile | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ver, setVer] = useState(0);
  const [text, setText] = useState("");
  const [way, setWayState] = useState<MergeWay>(() => loadMergeWay(repo.mergeWays));
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const setWay = (w: MergeWay) => { setWayState(w); saveMergeWay(w); };

  // 換 PR 時回到對話分頁
  useEffect(() => { setTab("conv"); setDetail(null); setFiles(null); setOpenFile(null); setText(""); }, [n]);
  useEffect(() => {
    let live = true;
    setErr(null);
    api.prDetail(root, n).then((d) => live && setDetail(d)).catch((e) => live && setErr(errText(e)));
    return () => { live = false; };
  }, [root, n, pr.updatedAt, ver]);
  useEffect(() => {
    if (tab !== "files") return;
    let live = true;
    api.prFiles(root, n).then((f) => live && setFiles(f)).catch((e) => live && setErr(errText(e)));
    return () => { live = false; };
  }, [root, n, tab, pr.updatedAt, ver]);

  const act = async (label: string, fn: () => Promise<unknown>, ok?: string) => {
    const done = await run(label, fn, ok);
    setVer((v) => v + 1);
    onChanged();
    return done;
  };
  const onAction = (a: PrAction | "merge") => {
    if (a === "merge") return act("pr-merge", () => api.prMerge(root, n, way, false), `已合併 #${n}`).then((ok) => ok && onMerged());
    if (a === "auto") return act("pr-auto", () => api.prMerge(root, n, way, true), `#${n} 會在檢查通過後自動合併`);
    if (a === "disableAuto") return act("pr-auto", () => api.prDisableAuto(root, n), "已取消自動合併");
    if (a === "ready") return act("pr-ready", () => api.prReady(root, n), `#${n} 已標成可審查`);
    if (a === "update") return act("pr-update", () => api.prUpdateBranch(root, n), `已把 ${pr.base} 合進 ${pr.head}`);
    if (a === "resolve") return onResolve();
  };
  const send = (kind: ReviewKind | "plain") => {
    const body = text.trim();
    const fn = kind === "plain" ? () => api.prComment(root, n, body) : () => api.prReview(root, n, kind, body);
    const ok = kind === "approve" ? "已核准" : kind === "request-changes" ? "已要求修改" : "已留言";
    act("pr-review", fn, ok).then((done) => done && setText(""));
  };

  const st = mergeState(pr, repo);
  const cs = checkSummary(pr.checks);
  const ways = MERGE_WAYS.filter((w) => repo.mergeWays.includes(w.id));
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
      {menu && <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)}
        items={ways.map((w) => ({ label: <span className="way">{w.label}<small>{w.hint}</small></span>, on: w.id === way, onClick: () => setWay(w.id) }))} />}
    </div>
  );

  const reviewBox = (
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

  const body = (() => {
    if (err && !detail) return <div className="empty">{err}</div>;
    if (!detail) return <div className="empty">載入中…</div>;
    if (tab === "conv") return <>
      <div className="card"><div className="ch"><Avatar p={pr.author} /><b>{pr.author.login}</b> 開啟於 {isoRel(detail.createdAt)}</div>
        <div className="cb">{detail.body.trim() ? <Md text={detail.body} /> : <span className="muted">沒有說明</span>}</div></div>
      {timeline(detail).map((it, i) =>
        it.kind === "thread" || it.kind === "event" ? null
        : it.kind === "comment" ? (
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
    if (openFile) return (
      <div className="pr-diff">
        {openFile.patch === null
          ? <div className="empty">檔案太大或是二進位檔，請在 GitHub 看。<button className="btn sm ghost" onClick={() => setOpenFile(null)}>返回</button></div>
          : <DiffView active={active} path={openFile.path} label={`#${n}`} onClose={() => setOpenFile(null)}
              load={() => Promise.resolve({ text: openFile.patch!, binary: false, truncated: false })} />}
      </div>
    );
    if (!files) return <div className="empty">載入中…</div>;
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
    ["conv", "對話", detail ? timeline(detail).length : undefined],
    ["commits", "提交", detail?.commits.length],
    ["checks", "檢查", detail?.checks.length],
    ["files", "檔案", files?.length],
  ];
  const main = (
    <div className="pd">
      <div className="pd-head">
        <div className="pd-title">{pr.title} <span className="num">#{n}</span></div>
        <div className="pd-meta">
          <span className={`state${pr.isDraft ? " draft" : ""}`}>{pr.isDraft ? "草稿" : "開啟中"}</span>
          <Avatar p={pr.author} /><span>{pr.author.login} 想把</span><span className="bref">{pr.head}</span><span>合併到</span><span className="bref">{pr.base}</span>
        </div>
        <div className="ptabs">{tabs.map(([k, label, c]) => (
          <span key={k} className={tab === k ? "on" : ""} onClick={() => { setTab(k); setOpenFile(null); }}>{label}{c !== undefined && <small>{c}</small>}</span>
        ))}</div>
      </div>
      <div className={`pd-body${tab === "files" && openFile ? " flush" : ""}`}>{body}</div>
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
