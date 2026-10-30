import { useState, type ReactNode } from "react";
import { listRows, treeRows, type FileItem } from "../filetree";
import { IcFile, IcFolder } from "./icons";

export type { FileItem };

interface Props {
  items: FileItem[];
  mode: "tree" | "list";
  selectedKey: string | null;
  onSelect: (f: FileItem) => void;
  actions?: (f: FileItem) => ReactNode;
  /** 檔案右鍵 */
  onContext?: (f: FileItem, x: number, y: number) => void;
}

const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

export function FileTree({ items, mode, selectedKey, onSelect, actions, onContext }: Props) {
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const toggle = (k: string) => setClosed((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });

  const fileRow = (f: FileItem, indent: number, showDir: boolean) => (
    <div key={f.key} className={`tn${selectedKey === f.key ? " on" : ""}`} style={{ paddingLeft: indent }}
      onClick={() => onSelect(f)}
      onContextMenu={onContext ? (e) => { e.preventDefault(); onContext(f, e.clientX, e.clientY); } : undefined} title={f.origPath ? `${f.origPath} → ${f.path}` : f.path}>
      {!showDir && <IcFile className="ic" />}
      <span className="nm">{base(f.path)}{showDir && dirOf(f.path) && <span className="dir">{dirOf(f.path)}</span>}</span>
      {actions && <span className="hov" onClick={(e) => e.stopPropagation()}>{actions(f)}</span>}
      <span className={`st st-${f.status}`}>{f.status}</span>
    </div>
  );

  if (mode === "list") {
    return <div className="tree">{listRows(items).map((f) => fileRow(f, 16, true))}</div>;
  }

  return (
    <div className="tree">
      {treeRows(items, closed).map((r) => r.kind === "file" ? fileRow(r.item, 10 + r.depth * 14 + 18, false) : (
        <div key={"d:" + r.key} className={`tn dirrow${r.closed ? " closed" : ""}`} style={{ paddingLeft: 10 + r.depth * 14 }} onClick={() => toggle(r.key)}>
          <span className="tw">▼</span><IcFolder className="ic" /><span className="nm">{r.label}</span>
        </div>
      ))}
    </div>
  );
}
