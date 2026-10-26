// 檔案清單轉成樹狀或平鋪的顯示列。

export interface FileItem {
  key: string;
  path: string;
  status: string;
  origPath?: string | null;
}

export type TreeRow =
  | { kind: "dir"; key: string; label: string; depth: number; closed: boolean }
  | { kind: "file"; item: FileItem; depth: number };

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

const byPath = (a: FileItem, b: FileItem) => a.path.localeCompare(b.path);

/** 樹狀：資料夾在前、檔案在後；closed 裡的資料夾（以完整路徑為 key）不展開 */
export function treeRows(items: FileItem[], closed: Set<string>): TreeRow[] {
  const out: TreeRow[] = [];
  const walk = (node: Dir, depth: number, prefix: string) => {
    for (const [name, child0] of [...node.dirs.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      // 只有單一子資料夾的路徑合併顯示（app/src/ui）
      let label = name, key = prefix + name, child = child0;
      while (child.dirs.size === 1 && child.files.length === 0) {
        const [k, v] = [...child.dirs.entries()][0];
        label += "/" + k; key += "/" + k; child = v;
      }
      const isClosed = closed.has(key);
      out.push({ kind: "dir", key, label, depth, closed: isClosed });
      if (!isClosed) walk(child, depth + 1, key + "/");
    }
    for (const f of [...node.files].sort(byPath)) out.push({ kind: "file", item: f, depth });
  };
  walk(build(items), 0, "");
  return out;
}

/** 平鋪：依完整路徑排序 */
export const listRows = (items: FileItem[]) => [...items].sort(byPath);
