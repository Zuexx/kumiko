import type { ReactNode } from "react";
import { hue } from "../themes";
import type { TabView } from "../tabs";
import { IcClose, IcPlus } from "./icons";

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

/** 儲存庫分頁：A 頂端分頁列、B 工具列內膠囊、C 側欄清單 */
export function RepoTabs(p: RepoTabsProps) {
  const mod = p.mac ? "⌘" : "Ctrl+";
  const x = (t: TabItem) => (
    <button className="x" title={`關閉（${mod}W）`} onClick={(e) => { e.stopPropagation(); p.onClose(t.id); }}><IcClose /></button>
  );
  const common = (t: TabItem) => ({
    "data-tab": t.id,
    onClick: () => p.onSelect(t.id),
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); p.onContext(t.id, e.clientX, e.clientY); },
  });
  const branch = (t: TabItem) => (t.blank ? "尚未開啟" : t.branch ?? "");

  if (p.view === "C") return (
    <div className="rtabs rtabs-c">
      {p.items.map((t, i) => (
        <div key={t.id} className={`rt${t.id === p.active ? " on" : ""}`} {...common(t)}>
          <span className="av" style={{ background: t.blank ? "var(--muted)" : p.palette[hue(t.name) % p.palette.length] }}>
            {t.blank ? <IcPlus /> : t.name[0]?.toUpperCase()}
          </span>
          <div className="col"><span className="nm">{t.name}</span><span className="br">{branch(t)}</span></div>
          <span className="end">
            {t.wip ? <span className="wip" title="有未提交的變更" /> : i < 8 ? <span className="kbd">{mod}{i + 1}</span> : null}
            {x(t)}
          </span>
        </div>
      ))}
      <div className="rt add" onClick={p.onNew} title={`新分頁（${mod}T）`}><IcPlus />開啟儲存庫</div>
    </div>
  );
  return null;
}

/** 空白分頁與「找不到這個儲存庫」用的外框：B、C 版要把分頁畫在同樣的位置 */
export function TabFrame({ view, tabs, side, children }: { view: TabView; tabs: ReactNode; side: number; children: ReactNode }) {
  if (view === "C") return (
    <div className="tframe-c" style={{ gridTemplateColumns: `${side}px minmax(0, 1fr)` }}>
      <div className="side">{tabs}</div>
      <div className="tframe-body">{children}</div>
    </div>
  );
  return <div className="tframe-body">{children}</div>;
}
