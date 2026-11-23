// 「語法上色」設定：A 柔和（預設）／B 鮮明／C 極簡／關閉；只換 CSS（根元素的 data-syntax），不重算上色。
import { tr } from "./i18n";

type KV = { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void };
const ls = (): KV | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };

export type SyntaxScheme = "A" | "B" | "C" | "off";
export const SYNTAX_SCHEMES: { id: SyntaxScheme; label: string; hint: string }[] = [
  { id: "A", label: tr("柔和"), hint: tr("顏色和內文混一半，看得出結構又不搶差異的紅綠底色。") },
  { id: "B", label: tr("鮮明"), hint: tr("關鍵字、字串、數字、函式、型別、屬性各一色，資訊最多。") },
  { id: "C", label: tr("極簡"), hint: tr("只有關鍵字、字串、註解跟一般文字不同，最安靜。") },
  { id: "off", label: tr("關閉"), hint: tr("不上色，全部用內文色。") },
];

export function loadSyntax(s: KV | undefined = ls()): SyntaxScheme {
  try {
    const v = s?.getItem("kumiko.syntax");
    if (v === "A" || v === "B" || v === "C" || v === "off") return v;
  } catch { /* 無法存取時用預設 */ }
  return "A";
}
export function saveSyntax(v: SyntaxScheme, s: KV | undefined = ls()) {
  try { s?.setItem("kumiko.syntax", v); } catch { /* 忽略 */ }
}
