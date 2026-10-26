import { useState, type ReactNode } from "react";
import { IcFile, IcFolder } from "./icons";

export interface FileItem {
  key: string;
  path: string;
  status: string;
  origPath?: string | null;
}

interface Props {
  items: FileItem[];
  mode: "tree" | "list";
  selectedKey: string | null;
  onSelect: (f: FileItem) => void;
  actions?: (f: FileItem) => ReactNode;
}

interface Dir { dirs: Map<string, Dir>; files: FileItem[] }

function build(items: FileItem[]): Dir {
  const root: Dir = { dirs: new Map(), files: [] };
  for (const f of items) {
    const parts = f.path.split("/");
    let n = root;
    for (const d of parts.slice(0, -1)) {
      if (!n.dirs.has(d)) n.dirs.set(d, { dirs: new Map(), files: [] });
      n = n.dirs.get(d)!;
    }
    n.files.push(f);
  }
  return root;
}

const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

export function FileTree({ items, mode, selectedKey, onSelect, actions }: Props) {
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const toggle = (k: string) => setClosed((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });

  const fileRow = (f: FileItem, indent: number, showDir: boolean) => (
    <div key={f.key} className={`tn${selectedKey === f.key ? " on" : ""}`} style={{ paddingLeft: indent }}
      onClick={() => onSelect(f)} title={f.origPath ? `${f.origPath} → ${f.path}` : f.path}>
      {!showDir && <IcFile className="ic" />}
      <span className="nm">{base(f.path)}{showDir && dirOf(f.path) && <span className="dir">{dirOf(f.path)}</span>}</span>
      {actions && <span className="hov" onClick={(e) => e.stopPropagation()}>{actions(f)}</span>}
      <span className={`st st-${f.status}`}>{f.status}</span>
    </div>
  );

  if (mode === "list") {
    return <div className="tree">{[...items].sort((a, b) => a.path.localeCompare(b.path)).map((f) => fileRow(f, 16, true))}</div>;
  }

  const render = (node: Dir, depth: number, prefix: string): ReactNode[] => {
    const out: ReactNode[] = [];
    for (const [name, child0] of [...node.dirs.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      // 只有單一子資料夾的路徑合併顯示（app/src/ui）
      let label = name, key = prefix + name, child = child0;
      while (child.dirs.size === 1 && child.files.length === 0) {
        const [k, v] = [...child.dirs.entries()][0];
        label += "/" + k; key += "/" + k; child = v;
      }
      const isClosed = closed.has(key);
      out.push(
        <div key={"d:" + key} className={`tn dirrow${isClosed ? " closed" : ""}`} style={{ paddingLeft: 10 + depth * 14 }} onClick={() => toggle(key)}>
          <span className="tw">▼</span><IcFolder className="ic" /><span className="nm">{label}</span>
        </div>,
      );
      if (!isClosed) out.push(...render(child, depth + 1, key + "/"));
    }
    for (const f of [...node.files].sort((a, b) => a.path.localeCompare(b.path))) out.push(fileRow(f, 10 + depth * 14 + 18, false));
    return out;
  };
  return <div className="tree">{render(build(items), 0, "")}</div>;
}
