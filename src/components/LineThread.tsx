import { useState } from "react";
import type { PrThread } from "../ipc/api";
import { isoRel } from "../pr";
import { Avatar } from "./Avatar";
import { Md } from "./Markdown";
import { tr } from "../i18n";

interface ThreadProps {
  thread: PrThread;
  onReply: (body: string) => void | Promise<unknown>;
  onToggle: () => void;
  busy?: boolean;
}

/** 行內的留言串卡片：留言、狀態標籤、回覆框 */
export function LineThread({ thread, onReply, onToggle, busy }: ThreadProps) {
  const [replying, setReplying] = useState(false);
  const [text, setText] = useState("");
  if (!thread.comments.length) return null;
  const resolved = thread.status === "resolved";
  const send = async () => {
    const body = text.trim();
    if (!body || busy) return;
    try { await onReply(body); } catch { return; }
    setText(""); setReplying(false);
  };
  return (
    <div className={`lc-thread${resolved ? " res" : ""}`}>
      <div className="lc-th">
        <b>{tr("{length} 則留言", { length: thread.comments.length })}</b>
        <button className={`lc-st ${resolved ? "ok" : "act"}`} disabled={busy} onClick={onToggle}
          title={resolved ? tr("點一下改回進行中") : tr("點一下標為已解決")}>
          {resolved ? tr("已解決 ✓") : tr("進行中")}
        </button>
      </div>
      {thread.comments.map((c) => (
        <div key={c.id} className="lc-msg">
          <Avatar p={c.author} size={22} />
          <div className="lc-w">
            <small><b>{c.author.login}</b> · {isoRel(c.at)}</small>
            <Md text={c.body} />
          </div>
        </div>
      ))}
      {replying ? (
        <div className="lc-compose">
          <textarea autoFocus placeholder={tr("回覆…")} value={text} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") { e.stopPropagation(); setReplying(false); }
              else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); }
            }} />
          <div className="lc-acts">
            <button className="btn" onClick={() => setReplying(false)}>{tr("取消")}</button>
            <button className="btn pri" disabled={busy || !text.trim()} onClick={send}>{tr("回覆")}</button>
          </div>
        </div>
      ) : (
        <button className="lc-reply" onClick={() => setReplying(true)}>{tr("回覆…")}</button>
      )}
    </div>
  );
}

interface ComposeProps {
  /** 例如「第 12–15 行」 */
  label: string;
  onSubmit: (body: string) => void | Promise<unknown>;
  onCancel: () => void;
  busy?: boolean;
}

/** 新留言框；Esc 取消，且不讓差異檢視的 Esc 跟著關閉 */
export function LineCompose({ label, onSubmit, onCancel, busy }: ComposeProps) {
  const [text, setText] = useState("");
  const send = async () => {
    const body = text.trim();
    if (!body || busy) return;
    try { await onSubmit(body); } catch { return; }
    setText("");
  };
  return (
    <div className="lc-thread">
      <div className="lc-th"><b>{tr("新留言")}</b> · {label}</div>
      <div className="lc-compose">
        <textarea autoFocus placeholder={tr("寫下你的意見…（支援 Markdown）")} value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") { e.stopPropagation(); onCancel(); }
            else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); }
          }} />
        <div className="lc-acts">
          <button className="btn" onClick={onCancel}>{tr("取消")}</button>
          <button className="btn pri" disabled={busy || !text.trim()} onClick={send}>{tr("留言")}</button>
        </div>
      </div>
    </div>
  );
}
