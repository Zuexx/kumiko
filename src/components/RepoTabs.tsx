import type { ReactNode } from "react";
import { hue } from "../themes";
import type { TabView } from "../tabs";
import { IcClose, IcPlus } from "./icons";
import { tr } from "../i18n";

export interface TabItem { id: string; name: string; branch: string | null; wip: boolean; blank: boolean }

export interface RepoTabsProps {
  view: TabView;
  items: TabItem[];
  active: string;
  palette: string[];
  mac: boolean;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onNew: () => void;
  onMove: (id: string, to: number) => void;
  onContext: (id: string, x: number, y: number) => void;
}

/** 按住分頁移動超過 5px 開始拖；滑到別的分頁上就換到它的位置 */
function startReorder(e: React.PointerEvent<HTMLElement>, id: string, onMove: (id: string, to: number) => void) {
  if (e.button !== 0 || (e.target as HTMLElement).closest(".x")) return;
  const box = e.currentTarget.closest<HTMLElement>(".rtabs")!;
  const x0 = e.clientX, y0 = e.clientY;
  let on = false;
  const move = (ev: PointerEvent) => {
    if (!on) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      on = true;
      document.body.classList.add("tab-dragging");
    }
    const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>("[data-tab]");
    if (!over || !box.contains(over) || over.dataset.tab === id) return;
    onMove(id, [...box.querySelectorAll("[data-tab]")].indexOf(over));
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    if (!on) return;
    document.body.classList.remove("tab-dragging");
    // 放開時瀏覽器還會送一次 click，別讓它變成點分頁；沒送就在下一輪拿掉
    const eat = (ev: MouseEvent) => { ev.stopPropagation(); ev.preventDefault(); };
    window.addEventListener("click", eat, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", eat, { capture: true }), 0);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

/** 儲存庫分頁：A 頂端分頁列、B 工具列內膠囊、C 側欄清單 */
export function RepoTabs(p: RepoTabsProps) {
  const mod = p.mac ? "⌘" : "Ctrl+";
  const x = (t: TabItem) => (
    <button className="x" title={tr("關閉（{mod}W）", { mod })} onClick={(e) => { e.stopPropagation(); p.onClose(t.id); }}><IcClose /></button>
  );
  const common = (t: TabItem) => ({
    "data-tab": t.id,
    onClick: () => p.onSelect(t.id),
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); p.onContext(t.id, e.clientX, e.clientY); },
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => startReorder(e, t.id, p.onMove),
  });
  const branch = (t: TabItem) => (t.blank ? tr("尚未開啟") : t.branch ?? "");

  if (p.view === "A") return (
    <div className="rtabs rtabs-a">
      {p.items.map((t) => (
        <div key={t.id} className={`rt${t.id === p.active ? " on" : ""}`} {...common(t)}>
          {t.wip && <span className="wip" title={tr("有未提交的變更")} />}
          <span className="nm">{t.name}</span>
          {!t.blank && t.branch && <span className="br">{t.branch}</span>}
          {x(t)}
        </div>
      ))}
      <button className="addtab" onClick={p.onNew} title={tr("新分頁（{mod}T）", { mod })}><IcPlus /></button>
    </div>
  );
  if (p.view === "B") return (
    <div className="rtabs rtabs-b">
      {p.items.map((t) => (
        <div key={t.id} className={`rt${t.id === p.active ? " on" : ""}`} {...common(t)}>
          {t.wip && <span className="wip" title={tr("有未提交的變更")} />}
          <div className="col"><span className="nm">{t.name}</span><span className="br">{branch(t)}</span></div>
          {x(t)}
        </div>
      ))}
      <button className="addtab" onClick={p.onNew} title={tr("新分頁（{mod}T）", { mod })}><IcPlus /></button>
    </div>
  );
  if (p.view === "C") return (
    <div className="rtabs rtabs-c">
      {p.items.map((t, i) => (
        <div key={t.id} className={`rt${t.id === p.active ? " on" : ""}`} {...common(t)}>
          <span className="av" style={{ background: t.blank ? "var(--muted)" : p.palette[hue(t.name) % p.palette.length] }}>
            {t.blank ? <IcPlus /> : t.name[0]?.toUpperCase()}
          </span>
          <div className="col"><span className="nm">{t.name}</span><span className="br">{branch(t)}</span></div>
          <span className="end">
            {t.wip ? <span className="wip" title={tr("有未提交的變更")} /> : i < 8 ? <span className="kbd">{mod}{i + 1}</span> : null}
            {x(t)}
          </span>
        </div>
      ))}
      <div className="rt add" onClick={p.onNew} title={tr("新分頁（{mod}T）", { mod })}><IcPlus />{tr("開啟儲存庫")}</div>
    </div>
  );
  return null;
}

/** 空白分頁與「找不到這個儲存庫」用的外框：B、C 版要把分頁畫在同樣的位置 */
export function TabFrame({ view, tabs, side, children }: { view: TabView; tabs: ReactNode; side: number; children: ReactNode }) {
  if (view === "B") return (
    <div className="shell">
      <div className="toolbar">{tabs}</div>
      <div className="tframe-body">{children}</div>
    </div>
  );
  if (view === "C") return (
    <div className="tframe-c" style={{ gridTemplateColumns: `${side}px minmax(0, 1fr)` }}>
      <div className="side">{tabs}</div>
      <div className="tframe-body">{children}</div>
    </div>
  );
  return <div className="tframe-body">{children}</div>;
}
