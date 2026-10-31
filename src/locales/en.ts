// 英文翻譯：鍵是介面上的中文原文（和程式裡 tr("…") 一字不差）。
// 單複數寫成「單數|複數」。i18n.coverage.test.ts 會檢查有沒有漏翻、多出來沒用到的。

export const EN: Record<string, string> = {
  "擷取": "Fetch",
  "{n} 分鐘前": "{n} min ago",
  "{n} 個檔案": "{n} file|{n} files",
  "把 {s} 合併進 {t}": "Merge {s} into {t}",
  "{t} 會多一筆**合併提交**，把 {s} 帶進來": "{t} gets a **merge commit** bringing in {s}",
};
