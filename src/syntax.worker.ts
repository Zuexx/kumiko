// 在背景執行緒上色，大檔案不卡畫面。
import { diffTokens, highlightLines, type Lang } from "./syntax";
import type { DiffLine } from "./diff";

export type SyntaxReq = { kind: "lines"; lang: Lang; lines: string[] } | { kind: "diff"; lang: Lang; lines: DiffLine[] };
export type SyntaxJob = SyntaxReq & { id: number };

self.onmessage = (e: MessageEvent<SyntaxJob>) => {
  const j = e.data;
  const r = j.kind === "diff" ? diffTokens(j.lines, j.lang) : highlightLines(j.lines, j.lang);
  self.postMessage({ id: j.id, r });
};
