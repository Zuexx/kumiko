import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { commands } from "../ipc/bindings";
import { errText } from "../backendText";
import type { Ref, Refs, Worktree, WorktreeAdd } from "../ipc/types";
import { clickSelect, emptySel, planDelete, pruneSelection, refKey, type DeletePlan, type Jobs, type Sel } from "../branchSelect";
import { addableBranches, samePath, worktreeUsage } from "../worktree";
import { refFull } from "../hidden";
import { tr } from "../i18n";
import { DeleteBranchesDialog, TidyDialog } from "../components/BranchDelete";
import { AddWorktreeDialog, RemoveWorktreeDialog } from "../components/WorktreePanel";
import type { MenuItem } from "../components/ui";

interface Args {
  root: string;
  refs: Refs | null;
  busy: boolean;
  run: (label: string, fn: () => Promise<unknown>, ok?: string) => Promise<boolean>;
  toast: (text: string, err?: boolean) => void;
  onOpenPath: (path: string) => Promise<boolean>;
  onCloseRoot: (path: string) => void;
  onToggleHidden: (names: string[]) => void;
}

export function useBranchOps({ root, refs, busy, run, toast, onOpenPath, onCloseRoot, onToggleHidden }: Args) {
  const [sel, setSel] = useState<Sel>(emptySel);
  const [worktrees, setWorktrees] = useState<Worktree[]>([]);
  const [del, setDel] = useState<DeletePlan | null>(null);
  const [tidy, setTidy] = useState(false);
  const [adding, setAdding] = useState<{ initial?: string } | null>(null);
  const [removing, setRemoving] = useState<Worktree | null>(null);

  const loadWorktrees = useCallback(() => {
    commands.worktreeList(root).then(setWorktrees).catch(() => setWorktrees([]));
  }, [root]);
  useEffect(() => { if (refs) loadWorktrees(); }, [refs, loadWorktrees]);
  useEffect(() => {
    if (!refs) return;
    setSel((s) => pruneSelection(s, refs.refs.filter((r) => r.kind !== "tag").map(refKey)));
  }, [refs]);

  const usedBy = useMemo(() => worktreeUsage(worktrees, root), [worktrees, root]);
  const ctx = useMemo(() => ({ head: refs?.headBranch ?? null, usedBy }), [refs?.headBranch, usedBy]);

  const selKeys = [...sel.keys];
  const clear = () => setSel({ keys: new Set(), anchor: sel.anchor });
  const plainClick = (r: Ref) => { if (r.kind !== "tag") setSel({ keys: new Set(), anchor: refKey(r) }); };
  const multiClick = (r: Ref, mod: { toggle?: boolean; range?: boolean }, order: string[]) => setSel((s) => clickSelect(s, order, refKey(r), mod));

  const startDelete = async (keys: string[]) => {
    if (!refs) return;
    try {
      const status = await commands.branchStatus(root);
      setTidy(false);
      setDel(planDelete(keys, refs.refs, status, ctx));
    } catch (e) { toast(errText(e), true); }
  };

  const doDelete = async (jobs: Jobs) => {
    setDel(null);
    await run("delete", async () => {
      const failed: string[] = [];
      let ok = 0;
      if (jobs.local.length) {
        const out = await commands.deleteBranches(root, jobs.local);
        for (const o of out) { if (o.error) failed.push(`${o.name}: ${o.error}`); else ok++; }
      }
      for (const r of jobs.remote) {
        try { await commands.deleteRemoteBranch(root, r.remote, r.branch); ok++; }
        catch (e) { failed.push(`${r.remote}/${r.branch}: ${errText(e)}`); }
      }
      setSel(emptySel);
      if (ok) toast(tr("已刪除 {n} 個分支", { n: ok }));
      if (failed.length) toast(tr("有 {n} 個沒刪成：", { n: failed.length }) + "\n" + failed.join("\n"), true);
    });
  };

  const addWorktree = async (a: WorktreeAdd, open: boolean) => {
    await commands.worktreeAdd(root, a);
    setAdding(null);
    toast(tr("已建立工作樹 {name}", { name: a.branch }));
    loadWorktrees();
    if (open) await onOpenPath(a.path);
  };
  const removeWorktree = async (w: Worktree, force: boolean) => {
    await commands.worktreeRemove(root, w.path, force);
    setRemoving(null);
    onCloseRoot(w.path);
    toast(tr("已移除工作樹"));
    loadWorktrees();
  };

  const openIfUsed = (name: string): boolean => {
    const p = usedBy.get(name);
    if (!p) return false;
    onOpenPath(p);
    return true;
  };

  const worktreeProps = {
    list: worktrees, current: root,
    onAdd: () => setAdding({}),
    onOpen: (w: Worktree) => { if (!samePath(w.path, root)) onOpenPath(w.path); },
    onMenu: (w: Worktree, x: number, y: number): { x: number; y: number; items: MenuItem[] } => {
      const here = samePath(w.path, root);
      return { x, y, items: [
        { label: tr("在新分頁開啟"), onClick: () => onOpenPath(w.path), disabled: here ? tr("這就是目前的分頁") : w.prunable ? tr("資料夾不見了") : undefined },
        { label: tr("在檔案總管中顯示"), onClick: () => commands.revealFile(w.path, ".git").catch((e) => toast(errText(e), true)), disabled: w.prunable ? tr("資料夾不見了") : undefined },
        { sep: true },
        { label: tr("移除工作樹…"), onClick: () => setRemoving(w), danger: true, disabled: w.isMain ? tr("主工作樹不能移除") : here ? tr("先切到別的分頁再移除") : undefined },
      ] };
    },
  };

  const multiMenu = (r: Ref): MenuItem[] | null => {
    if (r.kind === "tag" || sel.keys.size < 2 || !sel.keys.has(refKey(r)) || !refs) return null;
    const chosen = refs.refs.filter((x) => sel.keys.has(refKey(x)));
    const names = chosen.map(refFull).filter((x): x is string => !!x && !(x === `refs/heads/${refs.headBranch}`));
    return [
      { label: tr("刪除 {n} 個分支…", { n: chosen.length }), onClick: () => startDelete(selKeys), danger: true },
      { sep: true },
      { label: tr("在提交圖上隱藏這 {n} 個", { n: chosen.length }), onClick: () => onToggleHidden(names), disabled: names.length ? undefined : tr("目前分支一律畫在圖上") },
    ];
  };
  const extraBranchItems = (r: Ref): MenuItem[] => [
    { sep: true },
    ...(r.kind === "local" && addableBranches([r.name], worktrees).length
      ? [{ label: tr("在新工作樹開啟…"), onClick: () => setAdding({ initial: r.name }) } as MenuItem] : []),
    { label: tr("整理分支…"), onClick: () => setTidy(true) },
  ];

  const nodes: ReactNode = <>
    {sel.keys.size > 0 && (
      <div className="selbar branches">
        <span>{tr("已選 {n} 個分支", { n: sel.keys.size })}</span>
        <button className="btn" onClick={clear}>{tr("取消")}</button>
        <button className="btn danger" disabled={busy} onClick={() => startDelete(selKeys)}>{tr("刪除…")}</button>
      </div>
    )}
    {del && <DeleteBranchesDialog plan={del} busy={busy} onOk={doDelete} onClose={() => setDel(null)} />}
    {tidy && refs && <TidyDialog root={root} refs={refs.refs} ctx={ctx} onDelete={startDelete} onClose={() => setTidy(false)} />}
    {adding && refs && (
      <AddWorktreeDialog list={worktrees} local={refs.refs.filter((r) => r.kind === "local").map((r) => r.name)}
        remote={refs.refs.filter((r) => r.kind === "remote" && !r.remoteHead).map((r) => r.name)} head={refs.headBranch}
        initial={adding.initial} onOk={addWorktree} onClose={() => setAdding(null)} />
    )}
    {removing && <RemoveWorktreeDialog wt={removing} onOk={(f) => removeWorktree(removing, f)} onClose={() => setRemoving(null)} />}
  </>;

  return {
    selected: sel.keys, plainClick, multiClick, usedBy, worktreeProps, multiMenu, extraBranchItems, openIfUsed, nodes,
    openTidy: () => setTidy(true), openAdd: () => setAdding({}),
  };
}
