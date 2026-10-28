// PR 說明與留言的 Markdown：marked 轉 HTML，DOMPurify 濾掉腳本與事件屬性。

import DOMPurify from "dompurify";
import { marked } from "marked";

export function renderMarkdown(text: string): string {
  if (!text.trim()) return "";
  const html = marked.parse(text, { async: false, gfm: true, breaks: true }) as string;
  return DOMPurify.sanitize(html);
}
