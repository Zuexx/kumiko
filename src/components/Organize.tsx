// 整理提交：清單、工具、摘要、前後圖解，三種版面（A 對話框／B 提交圖上方／C 右欄）共用。
// useOrganize 管打開、讀範圍、套用；RepoView 只要把回傳的幾塊放到對的位置。
import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { api, errText, type OrgRange, type OrgResult } from "../api";
import { chip, init, move, moveTo, reset, reword, squash, summary, toGroups, toggleDrop, undo, unsquash, type OrgItem, type OrgState, type OrganizeView } from "../organize";
import { isTypingTarget } from "../undo";
import { tr } from "../i18n";

interface Session { range: OrgRange; s: OrgState; sel: Set<string>; editing: string | null }

export interface OrganizeOpts {
  root: string | null;
  view: OrganizeView;
  active: boolean;
  busy: boolean;
  headHash: string | null;
  /** refs／status 變了就換的字串，用來重抓可整理的筆數 */
  stamp: string;
  run: (label: string, fn: () => Promise<unknown>, ok?: string) => Promise<boolean>;
  toast: (text: string, err?: boolean) => void;
  /** 套用完成後選到新的最新一筆 */
  onSelect: (hash: string) => void;
}

export function useOrganize(o: OrganizeOpts) {
  const [count, setCount] = useState(0);
  const [ses, setSes] = useState<Session | null>(null);
  const waitFrom = useRef<string | null>(null);

  useEffect(() => {
    if (!o.root) return;
    let live = true;
    api.organizeCount(o.root).then((n) => live && setCount(n)).catch(() => live && setCount(0));
    return () => { live = false; };
  }, [o.root, o.stamp]);

  // 套用後等 HEAD 換掉再選新的最新一筆
  useEffect(() => {
    if (waitFrom.current && o.headHash && o.headHash !== waitFrom.current) {
      waitFrom.current = null;
      o.onSelect(o.headHash);
    }
  }, [o.headHash]); // eslint-disable-line react-hooks/exhaustive-deps

  const open = useCallback(async (focus?: string) => {
    if (!o.root) return;
    try {
      const range = await api.organizeRange(o.root);
      if (range.blocked) return o.toast(range.blocked, true);
      const sel = new Set(focus && range.commits.some((c) => c.sha === focus) ? [focus] : []);
      setSes({ range, s: init(range.commits), sel, editing: null });
    } catch (e) { o.toast(errText(e), true); }
  }, [o.root, o.toast]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = () => setSes(null);
  const edit = (f: (s: OrgState) => OrgState, sel?: Set<string>) =>
    setSes((x) => (x ? { ...x, s: f(x.s), sel: sel ?? x.sel, editing: null } : x));

  const apply = async () => {
    if (!ses || !o.root || o.busy) return;
    const root = o.root, { range, s } = ses;
    let res: OrgResult | null = null;
    const ok = await o.run("organize", async () => {
      try {
        res = await api.organizeCommits(root, range.head, range.base, toGroups(s));
      } catch (e) {
        // 分支在整理時變了：重新讀清單（改到一半的會清掉）
        const fresh = await api.organizeRange(root).catch(() => null);
        if (fresh && !fresh.blocked && fresh.head !== range.head) setSes({ range: fresh, s: init(fresh.commits), sel: new Set(), editing: null });
        throw e;
      }
    });
    const r = res as OrgResult | null;
    if (!ok || !r) return;
    setSes(null);
    if (r.stopped) {
      o.toast(tr("整理停在衝突：解決後按「繼續整理」，或按「放棄整理」回到原樣"));
      return;
    }
    o.toast([
      tr("已整理：{before} 筆 → {after} 筆。", { before: r.before, after: r.after }),
      r.emptied ? tr("{n} 筆整理後沒有改動，已一併拿掉。", { n: r.emptied }) : "",
      r.stashKept ? tr("未提交的改動放回時衝突，留在暫存區。") : "",
    ].filter(Boolean).join(" "));
    waitFrom.current = range.head;
  };

  // 視窗內：⌘Z 退回整理中的上一步，Esc 關掉；外面的快捷鍵由 RepoView 看 opened 讓開
  useEffect(() => {
    if (!ses || !o.active) return;
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(document.activeElement)) return;
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z") { e.preventDefault(); edit(undo); }
      else if (e.key === "Escape" && !ses.editing) close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const parts = ses ? partsOf({ ses, setSes, edit, busy: o.busy, onApply: apply, onClose: close }) : null;
  const v = o.view;
  return {
    count,
    open,
    opened: !!ses,
    overlay: ses && v === "A" ? (
      <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && !summary(ses.s).changed && close()}>
        <div className="modal org-dialog">
          <div className="org">{parts!.head}{parts!.tools}{parts!.list}</div>
          <div className="org-side">{parts!.summary}{parts!.diagram}{parts!.actions}</div>
        </div>
      </div>
    ) : null,
    center: ses && v === "B" ? (
      <div className="org-inplace">
        <div className="org-banner"><b>{tr("整理提交中")}</b><span className="grow">{parts!.oneLine}</span>{parts!.buttons}</div>
        <div className="org">{parts!.tools}{parts!.list}</div>
      </div>
    ) : null,
    detail: ses && v === "B" ? <div className="org org-pad">{parts!.summary}{parts!.diagram}</div>
      : ses && v === "C" ? <div className="org org-pad">{parts!.head}{parts!.tools}{parts!.list}{parts!.summary}{parts!.diagram}{parts!.actions}</div>
      : null,
  };
}

interface PartsProps {
  ses: Session;
  setSes: (f: (x: Session | null) => Session | null) => void;
  edit: (f: (s: OrgState) => OrgState, sel?: Set<string>) => void;
  busy: boolean;
  onApply: () => void;
  onClose: () => void;
}

const key = (i: OrgItem) => i.ids[0];

/** 各塊拆開給三種版面排 */
function partsOf({ ses, setSes, edit, busy, onApply, onClose }: PartsProps) {
  const { range, s, sel, editing } = ses;
  const sum = summary(s);
  const picked = s.items.filter((i) => sel.has(key(i)));
  const one = picked.length === 1 ? picked[0] : null;
  const allDrop = picked.length > 0 && picked.every((i) => i.drop);
  const byId = new Map(range.commits.map((c) => [c.sha, c]));
  const setSel = (next: Set<string>) => setSes((x) => (x ? { ...x, sel: next } : x));
  const setEditing = (k: string | null) => setSes((x) => (x ? { ...x, editing: k } : x));

  const head = (
    <div>
      <h3>{tr("整理 {branch} 的提交", { branch: range.branch })}</h3>
      <div className="org-sub">{tr("列出可以整理的 {n} 筆，新的在上面，跟提交圖同一個方向。", { n: range.commits.length })}
        {range.older > 0 && <><br />{tr("還有 {n} 筆更早的未推送提交，這次不能整理。", { n: range.older })}</>}</div>
    </div>
  );

  const tools = (
    <div className="org-tools">
      <button disabled={picked.length < 2} onClick={() => edit((x) => squash(x, picked.map(key)), new Set([key(picked[picked.length - 1])]))}>
        {picked.length >= 2 ? tr("合併成一筆（{n}）", { n: picked.length }) : tr("合併成一筆")}</button>
      <button disabled={!one} onClick={() => one && setEditing(key(one))}>{tr("改訊息")}</button>
      <button disabled={!one} onClick={() => one && edit((x) => move(x, key(one), -1))}>{tr("上移")}</button>
      <button disabled={!one} onClick={() => one && edit((x) => move(x, key(one), 1))}>{tr("下移")}</button>
      <button className="danger" disabled={!picked.length} onClick={() => edit((x) => toggleDrop(x, picked.map(key)))}>{allDrop ? tr("取消丟掉") : tr("丟掉")}</button>
      {one && one.ids.length > 1 && <button onClick={() => edit((x) => unsquash(x, key(one)), new Set())}>{tr("拆回原本的")}</button>}
      <button className="r" disabled={s.items === s.start} onClick={() => edit(reset, new Set())}>{tr("全部還原")}</button>
    </div>
  );

  const chipText = (i: OrgItem) => {
    const c = chip(s, i);
    return c === "drop" ? tr("丟掉") : c === "squash" ? tr("{n} 筆合一", { n: i.ids.length }) : c === "reword" ? tr("改訊息") : c === "move" ? tr("換位置") : tr("保留");
  };
  const filesText = (i: OrgItem) => {
    const more = i.ids.length === 1 ? byId.get(i.ids[0])?.moreFiles ?? 0 : Math.max(0, i.files.length - 3);
    const shown = i.files.slice(0, 3).join(", ");
    const f = more ? tr("{files} 等 {n} 個檔案", { files: shown, n: Math.min(3, i.files.length) + more }) : shown;
    return i.ids.length > 1 ? tr("{n} 筆的改動 · {files}", { n: i.ids.length, files: f }) : f;
  };

  const list = (
    <div className="org-list">
      {s.items.map((i, at) => (
        <OrgRow key={key(i)} item={i} chip={chip(s, i)} chipText={chipText(i)} files={filesText(i)} sel={sel.has(key(i))} editing={editing === key(i)}
          onClick={(e) => {
            const k = key(i);
            if (e.metaKey || e.ctrlKey) { const n = new Set(sel); if (n.has(k)) n.delete(k); else n.add(k); setSel(n); }
            else setSel(new Set([k]));
          }}
          onCheck={(on) => { const n = new Set(sel); if (on) n.add(key(i)); else n.delete(key(i)); setSel(n); }}
          onEdit={() => setEditing(key(i))}
          onRename={(text) => (text === null ? setEditing(null) : edit((x) => reword(x, key(i), text)))}
          onDropOn={(from) => edit((x) => moveTo(x, from, at))} />
      ))}
      {range.locked.length > 0 && <div className="org-lockline">{tr("以下的提交不能整理")}</div>}
      {range.locked.map((l) => (
        <div key={l.sha} className="ci locked">
          <span className="hd">🔒</span><span />
          <div className="m"><div className="t">{l.subject}</div>
            <div className="s">{l.reason === "merge" ? tr("合併提交：它和更早的提交不能整理") : l.reason === "pushed" ? tr("已推送") : tr("在主幹上")}</div></div>
          <span className="chip">{l.reason === "merge" ? tr("合併") : l.reason === "pushed" ? tr("已推送") : tr("主幹")}</span>
        </div>
      ))}
    </div>
  );

  const counts = [
    sum.groups && tr("合併 {n} 組", { n: sum.groups }),
    sum.rewords && tr("改 {n} 則訊息", { n: sum.rewords }),
    sum.drops && tr("丟掉 {n} 筆", { n: sum.drops }),
    sum.moved && tr("調整順序"),
  ].filter(Boolean) as string[];
  const firstLine = sum.changed
    ? tr("{before} 筆 → {after} 筆：{parts}。", { before: sum.before, after: sum.after, parts: (counts.length ? counts : [tr("調整順序")]).join(tr("、")) })
    : null;
  const summaryNode = (
    <div className="org-summary">
      {firstLine ? <>
        <b>{firstLine}</b>
        {sum.drops > 0 && <div className="w">{tr("丟掉的提交裡的改動會從分支上拿掉。")}</div>}
        {sum.risky && <div>{tr("調順序或丟掉可能會衝突，衝突時會進衝突編輯器，可以繼續或整個放棄。")}</div>}
        {range.shared.map(([b, n]) => <div key={b}>{tr("分支 {b} 也包含其中 {n} 筆，整理後 {b} 不會跟著改。", { b, n })}</div>)}
        <div>{tr("套用後可以用「復原上一步」一次退回。")}</div>
      </> : tr("還沒有任何改變。勾選幾筆按「合併成一筆」、雙擊訊息改字、拖曳左邊的 ⋮⋮ 調順序。")}
    </div>
  );

  const base = <div className="dn base"><i /><span>{range.baseLabel}</span></div>;
  const diagram = (
    <div className="org-diag">
      <div><h5>{tr("現在")}</h5><div className="col">{range.commits.map((c) => <div key={c.sha} className="dn"><i /><span>{c.subject}</span></div>)}{base}</div></div>
      <div className="arrow">→</div>
      <div><h5>{tr("整理後")}</h5><div className="col">{s.items.map((i) => (
        <div key={key(i)} className={`dn${i.drop ? " gone" : i.ids.length > 1 ? " sq" : ""}`}><i /><span>{i.drop ? i.orig : i.msg}</span></div>
      ))}{base}</div></div>
    </div>
  );

  const buttons = <>
    <button className="btn" onClick={onClose}>{tr("取消")}</button>
    <button className="btn pri" disabled={!sum.changed || busy} onClick={onApply}>{busy ? tr("整理中…") : tr("套用整理")}</button>
  </>;
  const actions = <div className="org-actions"><span className="tip">{tr("{key}Z 復原整理中的上一步", { key: /Mac/.test(navigator.platform) ? "⌘" : "Ctrl+" })}</span>{buttons}</div>;
  return { head, tools, list, summary: summaryNode, diagram, actions, buttons, oneLine: firstLine ?? tr("勾選、拖曳下面的提交來整理") };
}

interface RowProps {
  item: OrgItem; chip: string; chipText: string; files: string; sel: boolean; editing: boolean;
  onClick: (e: MouseEvent) => void; onCheck: (on: boolean) => void; onEdit: () => void;
  /** null＝取消 */
  onRename: (text: string | null) => void;
  /** 別的列拖到這列上 */
  onDropOn: (from: string) => void;
}

const CHIP_CLASS: Record<string, string> = { squash: " sq", reword: " rw", drop: " dr", move: " mv", keep: "" };

function OrgRow({ item, chip: c, chipText, files, sel, editing, onClick, onCheck, onEdit, onRename, onDropOn }: RowProps) {
  const [over, setOver] = useState(false);
  const [drag, setDrag] = useState(false);
  const done = useRef(false);
  return (
    <div className={`ci${sel ? " sel" : ""}${item.drop ? " dropped" : ""}${over ? " over" : ""}${drag ? " drag" : ""}`}
      draggable={!editing}
      onDragStart={(e) => { e.dataTransfer.setData("text/x-kumiko-org", item.ids[0]); e.dataTransfer.effectAllowed = "move"; setDrag(true); }}
      onDragEnd={() => setDrag(false)}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("text/x-kumiko-org")) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const from = e.dataTransfer.getData("text/x-kumiko-org"); if (from && from !== item.ids[0]) onDropOn(from); }}
      onClick={(e) => { if (!(e.target as HTMLElement).closest("input")) onClick(e); }}>
      <span className="hd" title={tr("拖曳調整順序")}>⋮⋮</span>
      <input type="checkbox" checked={sel} onChange={(e) => onCheck(e.target.checked)} />
      <div className="m">
        <div className="t" title={editing ? undefined : tr("雙擊修改訊息")} onDoubleClick={onEdit}>
          {editing ? (
            <input autoFocus defaultValue={item.msg} spellCheck={false}
              onFocus={(e) => { done.current = false; e.target.select(); }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") { done.current = true; onRename(e.currentTarget.value); }
                if (e.key === "Escape") { done.current = true; onRename(null); }
              }}
              onBlur={(e) => { if (!done.current) onRename(e.target.value); }} />
          ) : item.msg}
        </div>
        <div className="s">{files}</div>
      </div>
      <span className={`chip${CHIP_CLASS[c]}`}>{chipText}</span>
    </div>
  );
}
