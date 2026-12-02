// 標籤與分支的編輯：建立標籤、刪除標籤、分支改名、設定上游。
// A 用中央對話框；B 在提交圖或側欄就地編輯，旁邊跳小卡片。刪除標籤兩種都用確認窗。
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { api, errText, type PrSummary, type Ref, type Refs } from "../ipc/api";
import { adoErrText } from "../accounts";
import {
  loadTagPush, refNameError, renamePlan, saveTagPush, suggestTags, upstreamChoices, type RefEditView,
} from "../refEdit";
import { tr, trn } from "../i18n";

export type RefEditReq =
  | { kind: "tag"; target: string; title: string; subject?: string }
  | { kind: "rename"; ref: Ref }
  | { kind: "upstream"; ref: Ref }
  | { kind: "deleteTag"; ref: Ref };

interface Ctx {
  repo: string;
  refs: Refs;
  view: RefEditView;
  /** null＝還不知道遠端有哪些標籤 */
  remoteTags: Set<string> | null;
  openPrs: PrSummary[];
  /** 提交在不在目前載入的提交圖裡（B 樣式要在那一列就地編輯） */
  inGraph: (hash: string) => boolean;
  /** 捲到那一列 */
  jump: (hash: string) => void;
  toast: (text: string, err?: boolean) => void;
  /** 動過參照之後重讀；tags 為 true 時也重查遠端標籤 */
  changed: (tags: boolean) => void;
}

const msg = (e: unknown) => adoErrText(errText(e));
const short = (h: string) => h.slice(0, 7);
/** 推送與刪除遠端用的遠端（同後端 pick_remote，沒指定分支時） */
const defaultRemote = (remotes: string[]) => remotes.find((r) => r === "origin") ?? remotes[0] ?? null;

export function useRefEdit(c: Ctx) {
  const [req, setReq] = useState<RefEditReq | null>(null);
  const [inline, setInline] = useState(false);
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [push, setPush] = useState(loadTagPush);
  const [remote, setRemote] = useState(true);
  const [query, setQuery] = useState("");
  const [pick, setPick] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);

  const tagNames = c.refs.refs.filter((r) => r.kind === "tag").map((r) => r.name);
  const localNames = c.refs.refs.filter((r) => r.kind === "local").map((r) => r.name);
  const remoteName = defaultRemote(c.refs.remotes);

  // 右鍵選單的 callback 可能是舊的，start 一律讀最新的資料
  const live = useRef({ c, tagNames });
  live.current = { c, tagNames };

  const start = (r: RefEditReq) => {
    const { c, tagNames } = live.current;
    setFail(null); setBusy(false); setQuery(""); setMessage("");
    const canInline = c.view === "B" && (r.kind !== "tag" || c.inGraph(r.target));
    setInline(r.kind !== "deleteTag" && canInline);
    if (r.kind === "tag") {
      setName(suggestTags(tagNames).fill);
      setPush(loadTagPush());
      if (canInline) c.jump(r.target);
    }
    if (r.kind === "rename") {
      setName(r.ref.name);
      setRemote(renamePlan(r.ref, c.refs.refs, c.openPrs).defaultRemote);
    }
    if (r.kind === "upstream") setPick(r.ref.upstream);
    if (r.kind === "deleteTag") setRemote(false);
    setReq(r);
  };
  const close = () => { if (!busy) setReq(null); };

  // 送出：成功就關掉並顯示結果；失敗留著讓使用者改
  const go = async (fn: () => Promise<{ text: string; err?: boolean }>, tags: boolean) => {
    setBusy(true); setFail(null);
    try {
      const r = await fn();
      setReq(null);
      c.toast(r.text, r.err);
    } catch (e) {
      setFail(msg(e));
    } finally {
      setBusy(false);
      c.changed(tags);
    }
  };

  // ---------- 建立標籤 ----------
  const sug = suggestTags(tagNames);
  // 送出中不重新檢查名稱：本機已經改好、還在推送時，名稱會被當成「已經有了」
  const tagErr = req?.kind === "tag" && !busy ? refNameError(name, tagNames, "tag") : null;
  const submitTag = () => {
    if (req?.kind !== "tag" || tagErr || busy) return;
    const n = name.trim(), wantPush = push && !!remoteName;
    saveTagPush(push);
    void go(async () => {
      const step = await api.createTag(c.repo, n, req.target, message.trim() || null, wantPush);
      if (!step) return { text: tr("已建立標籤 {n}", { n }) };
      if (step.error) return { text: tr("已建立 {n}，但推送到 {remote} 失敗：{v}", { n, remote: step.remote, v: msg(step.error) }), err: true };
      return { text: tr("已建立 {n} 並推送到 {remote}", { n, remote: step.remote }) };
    }, true);
  };
  const tagHint = (
    <div className="re-sug">
      {sug.latest ? <>{tr("最近的標籤是 {latest}", { latest: sug.latest })}</> : tr("還沒有版號標籤")}
      {sug.others.length > 0 && <> · {tr("也可以用")} {sug.others.map((o) => <b key={o} onClick={() => setName(o)}>{o}</b>)}</>}
    </div>
  );
  const tagExtras = (
    <>
      <textarea className="re-msg" value={message} placeholder={tr("說明（選填，填了會建立附註標籤）")} spellCheck={false}
        onChange={(e) => setMessage(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submitTag(); } }} />
      {remoteName && (
        <label className="opt"><input type="checkbox" checked={push} onChange={(e) => setPush(e.target.checked)} />
          <span>{tr("建立後推送到 {remoteName}", { remoteName })}<small>{tr("別人拉取時才看得到這個標籤")}</small></span></label>
      )}
    </>
  );

  // ---------- 改名 ----------
  const plan = req?.kind === "rename" ? renamePlan(req.ref, c.refs.refs, c.openPrs) : null;
  const renameErr = req?.kind === "rename" && !busy
    ? (name.trim() === req.ref.name ? tr("和原本的名稱一樣") : refNameError(name, localNames, "branch")) : null;
  const submitRename = () => {
    if (req?.kind !== "rename" || !plan || renameErr || busy) return;
    const old = req.ref.name, n = name.trim(), alsoRemote = plan.ask && !plan.disabled && remote;
    void go(async () => {
      const r = await api.renameBranch(c.repo, old, n, alsoRemote);
      if (r.remote && r.pushError) return { text: tr("本機已改成 {n}；推送新名稱到 {remote} 失敗：{v}", { n, remote: r.remote, v: msg(r.pushError) }), err: true };
      if (r.remote && r.deleteError) return { text: tr("已改名並推送 {n}，但刪除 {remote} 上的 {old} 失敗：{v}", { n, remote: r.remote, old, v: msg(r.deleteError) }), err: true };
      return { text: r.remote ? tr("已把 {old} 改名成 {name}（{remote} 也一起改了）", { old, name: n, remote: r.remote }) : tr("已把 {old} 改名成 {name}", { old, name: n }) };
    }, false);
  };
  const remoteChoice = plan?.ask && (
    <div className="re-radio">
      <label className={`re-op${remote && !plan.disabled ? " on" : ""}${plan.disabled ? " off" : ""}`}>
        <input type="radio" checked={remote && !plan.disabled} disabled={!!plan.disabled} onChange={() => setRemote(true)} />
        <span>{tr("遠端也一起改名")}
          <small>{plan.disabled ?? tr("推送新名稱、刪掉 {remote} 上的舊名稱，並改追蹤新名稱", { remote: plan.remote })}</small>
          {!plan.disabled && plan.closes.length > 0 && <small className="re-danger">{tr("刪掉遠端的舊名稱會關閉 {prs}", { prs: plan.closes.map((n) => `#${n}`).join(tr("、")) })}</small>}
        </span>
      </label>
      <label className={`re-op${!remote || plan.disabled ? " on" : ""}`}>
        <input type="radio" checked={!remote || !!plan.disabled} onChange={() => setRemote(false)} />
        <span>{tr("只改本機")}<small>{tr("遠端維持 {name}，繼續追蹤它", { name: req?.kind === "rename" ? req.ref.name : "" })}</small></span>
      </label>
    </div>
  );

  // ---------- 上游 ----------
  const choices = req?.kind === "upstream" ? upstreamChoices(req.ref, c.refs.refs, query) : [];
  const setUp = (b: Ref, up: string | null) => {
    if (busy) return;
    void go(async () => {
      await api.setUpstream(c.repo, b.name, up);
      return { text: up ? tr("{name} 現在追蹤 {up}", { name: b.name, up }) : tr("{name} 已不追蹤遠端分支", { name: b.name }) };
    }, false);
  };
  const upList = (b: Ref, oneClick: boolean) => (
    <div className="re-list">
      {choices.map((ch) => (
        <div key={ch.name} className={`re-li${(oneClick ? ch.current : pick === ch.name) ? " on" : ""}`}
          onClick={() => (oneClick ? setUp(b, ch.name) : setPick(ch.name))}>
          {ch.name}{(ch.same || ch.current) && <small>{[ch.same && tr("同名"), ch.current && tr("目前")].filter(Boolean).join(" · ")}</small>}
        </div>
      ))}
      {choices.length === 0 && <div className="re-li none">{tr("沒有符合的遠端分支")}</div>}
      {(b.upstream || b.gone) && (
        <div className={`re-li none${!oneClick && pick === null ? " on" : ""}`} onClick={() => (oneClick ? setUp(b, null) : setPick(null))}>{tr("不追蹤任何遠端分支")}</div>
      )}
    </div>
  );
  const goneNote = (b: Ref) => b.gone && <p className="re-note">{tr("原本追蹤的遠端分支已經不在了")}</p>;

  // ---------- 畫面 ----------
  const failLine = fail && <div className="re-err">{fail}</div>;
  let layer: ReactNode = null;
  let graphSlot: { hash: string; node: ReactNode } | null = null;
  let sideSlot: { name: string; node: ReactNode | null } | null = null;

  if (req?.kind === "deleteTag") {
    const t = req.ref, known = c.remoteTags?.has(t.name), canRemote = !!remoteName && (c.remoteTags === null || known);
    layer = (
      <Modal onClose={close} onEnter={() => submitDelete()}>
        <h3>{tr("刪除標籤 {name}？", { name: t.name })}</h3>
        <p>{tr("標籤只是指向 {hash} 的名字，刪掉不會影響任何提交。", { hash: short(t.hash) })}</p>
        {canRemote && (
          <label className="opt danger"><input type="checkbox" checked={remote} onChange={(e) => setRemote(e.target.checked)} />
            <span>{tr("也從 {remoteName} 刪除", { remoteName })}<small>{tr("其他人拉取後還是可能保留他們那份")}</small>
              {c.remoteTags === null && <small>{tr("無法確認 {remoteName} 有沒有這個標籤", { remoteName })}</small>}</span></label>
        )}
        {failLine}
        <div className="acts">
          <button className="btn" onClick={close}>{tr("取消")}</button>
          <button className="btn danger" disabled={busy} onClick={() => submitDelete()}>{busy ? tr("刪除中…") : tr("刪除")}</button>
        </div>
      </Modal>
    );
  }
  function submitDelete() {
    if (req?.kind !== "deleteTag" || busy) return;
    const t = req.ref, also = remote && !!remoteName && (c.remoteTags === null || c.remoteTags.has(t.name));
    void go(async () => {
      const step = await api.deleteTag(c.repo, t.name, also);
      const was = tr("（原本指向 {v}）", { v: short(t.hash) });
      if (step?.error) return { text: tr("本機已刪除 {name}{was}，{remote} 刪除失敗：{v}", { name: t.name, was, remote: step.remote, v: msg(step.error) }), err: true };
      return { text: tr("已刪除標籤 {name}{was}", { name: t.name, was }) + (step ? tr("，也已從 {remote} 刪除", { remote: step.remote }) : "") };
    }, true);
  }

  if (req?.kind === "tag" && !inline) {
    layer = (
      <Modal onClose={close} onEnter={submitTag}>
        <h3>{tr("在 {title} 加標籤", { title: req.title })}</h3>
        {req.subject && <p>{req.subject}</p>}
        <div className="re-field"><label>{tr("名稱")}</label>
          <input autoFocus value={name} spellCheck={false} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} />
          {tagErr ? <div className="re-err">{tagErr}</div> : tagHint}
        </div>
        {tagExtras}
        {failLine}
        <div className="acts">
          <button className="btn" onClick={close}>{tr("取消")}</button>
          <button className="btn pri" disabled={!!tagErr || busy} onClick={submitTag}>{busy ? tr("建立中…") : tr("建立標籤")}</button>
        </div>
      </Modal>
    );
  }
  if (req?.kind === "tag" && inline) {
    graphSlot = {
      hash: req.target,
      node: (
        <span className="pill re-newtag" data-inline-edit onMouseDown={(e) => e.stopPropagation()}>
          <input autoFocus value={name} spellCheck={false} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()}
            onKeyDown={(e) => { if (e.key === "Enter") submitTag(); if (e.key === "Escape") close(); }} />
        </span>
      ),
    };
    layer = (
      <InlineCard onCancel={close} place="below">
        {tagErr && <div className="re-err">{tagErr}</div>}
        {tagExtras}
        {failLine}
        <div className="re-hint">{trn("按 {enter} 建立、{esc} 取消", { enter: <kbd>Enter</kbd>, esc: <kbd>Esc</kbd> })}{sug.latest && <> {tr("· 最近的標籤 {latest}", { latest: sug.latest })}</>}</div>
      </InlineCard>
    );
  }

  if (req?.kind === "rename" && plan && !inline) {
    layer = (
      <Modal onClose={close} onEnter={submitRename}>
        <h3>{tr("幫 {name} 改名", { name: req.ref.name })}</h3>
        <div className="re-field"><label>{tr("新名稱")}</label>
          <input autoFocus value={name} spellCheck={false} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} />
          {renameErr && name.trim() !== req.ref.name && <div className="re-err">{renameErr}</div>}
        </div>
        {plan.ask && <p>{tr("這個分支已推送到 {upstream}。", { upstream: req.ref.upstream })}</p>}
        {plan.untouched && <p>{tr("遠端的 {untouched} 不受影響。", { untouched: plan.untouched })}</p>}
        {remoteChoice}
        {failLine}
        <div className="acts">
          <button className="btn" onClick={close}>{tr("取消")}</button>
          <button className="btn pri" disabled={!!renameErr || busy} onClick={submitRename}>{busy ? tr("改名中…") : tr("改名")}</button>
        </div>
      </Modal>
    );
  }
  if (req?.kind === "rename" && plan && inline) {
    sideSlot = {
      name: req.ref.name,
      node: (
        <input className="re-side-input" autoFocus value={name} spellCheck={false} onFocus={(e) => e.target.select()}
          onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
          onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") submitRename(); if (e.key === "Escape") close(); }} />
      ),
    };
    const err = renameErr && name.trim() !== req.ref.name ? renameErr : null;
    layer = (plan.ask || err || fail) ? (
      <InlineCard onCancel={close} place="below">
        {plan.ask && <div className="re-note">{tr("已推送到 {upstream}", { upstream: req.ref.upstream })}</div>}
        {remoteChoice}
        {err && <div className="re-err">{err}</div>}
        {failLine}
        <div className="re-hint">{trn("按 {enter} 改名、{esc} 取消", { enter: <kbd>Enter</kbd>, esc: <kbd>Esc</kbd> })}</div>
      </InlineCard>
    ) : <InlineCard onCancel={close} place="below" hidden />;
  }

  if (req?.kind === "upstream" && !inline) {
    const b = req.ref;
    layer = (
      <Modal onClose={close} onEnter={() => setUp(b, pick)}>
        <h3>{tr("{name} 要追蹤哪個遠端分支？", { name: b.name })}</h3>
        <p>{tr("設定後，拉取與推送都會對著它，側欄也會顯示領先／落後幾個提交。")}</p>
        {goneNote(b)}
        <input autoFocus value={query} placeholder={tr("搜尋遠端分支")} spellCheck={false} onChange={(e) => setQuery(e.target.value)} />
        {upList(b, false)}
        {failLine}
        <div className="acts">
          <button className="btn" onClick={close}>{tr("取消")}</button>
          <button className="btn pri" disabled={busy || pick === b.upstream} onClick={() => setUp(b, pick)}>{busy ? tr("設定中…") : tr("設定")}</button>
        </div>
      </Modal>
    );
  }
  if (req?.kind === "upstream" && inline) {
    const b = req.ref;
    sideSlot = { name: b.name, node: null };
    layer = (
      <InlineCard onCancel={close} place="right">
        <div className="re-note">{tr("{name} 追蹤：", { name: b.name })}</div>
        {goneNote(b)}
        {c.refs.refs.filter((r) => r.kind === "remote").length > 8 && (
          <input className="re-search" autoFocus value={query} placeholder={tr("搜尋")} spellCheck={false}
            onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === "Escape" && close()} />
        )}
        {upList(b, true)}
        {failLine}
      </InlineCard>
    );
  }

  return { start, graphSlot, sideSlot, layer };
}

function Modal({ children, onClose, onEnter }: { children: ReactNode; onClose: () => void; onEnter: () => void }) {
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal re-modal" onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
        if (e.key === "Enter" && !(e.target instanceof HTMLTextAreaElement)) onEnter();
      }}>{children}</div>
    </div>
  );
}

/** 貼著 [data-inline-edit] 的小卡片；捲動時跟著走，錨點不見了就取消，點外面也取消 */
function InlineCard({ children, onCancel, place, hidden }: { children?: ReactNode; onCancel: () => void; place: "below" | "right"; hidden?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const cancel = useRef(onCancel);
  cancel.current = onCancel;
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    let raf = 0, misses = 0;
    const update = () => {
      const a = document.querySelector("[data-inline-edit]");
      // 剛捲過去時那一列可能還沒畫出來，多等幾格
      if (!a) { if (++misses > 20) cancel.current(); else raf = requestAnimationFrame(update); return; }
      misses = 0;
      const r = a.getBoundingClientRect();
      const w = ref.current?.offsetWidth ?? 300;
      const next = place === "below"
        ? { x: Math.max(8, Math.min(r.left - 8, window.innerWidth - w - 8)), y: r.bottom + 10 }
        : { x: Math.min(r.right + 12, window.innerWidth - w - 8), y: Math.max(8, r.top - 8) };
      setPos((p) => (p && p.x === next.x && p.y === next.y ? p : next));
    };
    const later = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(update); };
    update();
    window.addEventListener("scroll", later, true);
    window.addEventListener("resize", later);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("scroll", later, true); window.removeEventListener("resize", later); };
  }, [place]);
  useEffect(() => {
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || document.querySelector("[data-inline-edit]")?.contains(t)) return;
      cancel.current();
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && cancel.current();
    window.addEventListener("mousedown", down);
    window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("mousedown", down); window.removeEventListener("keydown", esc); };
  }, []);
  if (hidden) return null;
  return (
    <div ref={ref} className={`re-pop ${place}`} style={pos ? { left: pos.x, top: pos.y } : { visibility: "hidden" }}>
      {children}
    </div>
  );
}
