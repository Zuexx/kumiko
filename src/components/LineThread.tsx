import { useEffect, useMemo, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { api, type Person, type PrThread } from "../api";
import { renderMarkdown } from "../markdown";
import { isoRel } from "../pr";
import { hue, initials } from "../themes";
import { Avatar } from "./Avatar";

// Azure DevOps 的頭像要帶權杖下載；同一個網址只下載一次
const adoCache = new Map<string, Promise<string>>();
function useAdoAvatar(avatar: string): string | null {
  const url = avatar.startsWith("ado:") ? avatar.slice(4) : null;
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!url) { setSrc(null); return; }
    let live = true;
    let p = adoCache.get(url);
    if (!p) {
      p = api.adoAvatar(url);
      adoCache.set(url, p);
      p.catch(() => adoCache.delete(url));
    }
    p.then((s) => live && setSrc(s)).catch(() => {});
    return () => { live = false; };
  }, [url]);
  return src;
}

function Face({ p }: { p: Person }) {
  const src = useAdoAvatar(p.avatar);
  const size = 22;
  if (src) return <img className="av" src={src} width={size} height={size} style={{ width: size, height: size }} alt="" title={p.login} />;
  if (p.avatar.startsWith("ado:")) {
    return (
      <span className="av" title={p.login}
        style={{ width: size, height: size, fontSize: 12, background: `hsl(${hue(p.login)} 45% 45%)` }}>
        {initials(p.login)}
      </span>
    );
  }
  return <Avatar p={p} size={size} />;
}

function Body({ text }: { text: string }) {
  const html = useMemo(() => renderMarkdown(text), [text]);
  return (
    <div className="md" dangerouslySetInnerHTML={{ __html: html }}
      onClick={(e) => {
        const a = (e.target as HTMLElement).closest("a");
        if (a?.href) { e.preventDefault(); openUrl(a.href).catch(() => {}); }
      }} />
  );
}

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
    if (!body) return;
    await onReply(body);
    setText(""); setReplying(false);
  };
  return (
    <div className={`lc-thread${resolved ? " res" : ""}`}>
      <div className="lc-th">
        <b>{thread.comments.length} 則留言</b>
        <button className={`lc-st ${resolved ? "ok" : "act"}`} disabled={busy} onClick={onToggle}
          title={resolved ? "點一下改回進行中" : "點一下標為已解決"}>
          {resolved ? "已解決 ✓" : "進行中"}
        </button>
      </div>
      {thread.comments.map((c) => (
        <div key={c.id} className="lc-msg">
          <Face p={c.author} />
          <div className="lc-w">
            <small><b>{c.author.login}</b> · {isoRel(c.at)}</small>
            <Body text={c.body} />
          </div>
        </div>
      ))}
      {replying ? (
        <div className="lc-compose">
          <textarea autoFocus placeholder="回覆…" value={text} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") { e.stopPropagation(); setReplying(false); }
              else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); }
            }} />
          <div className="lc-acts">
            <button className="btn" onClick={() => setReplying(false)}>取消</button>
            <button className="btn pri" disabled={busy || !text.trim()} onClick={send}>回覆</button>
          </div>
        </div>
      ) : (
        <button className="lc-reply" onClick={() => setReplying(true)}>回覆…</button>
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
  const send = () => { const body = text.trim(); if (body) onSubmit(body); };
  return (
    <div className="lc-thread">
      <div className="lc-th"><b>新留言</b> · {label}</div>
      <div className="lc-compose">
        <textarea autoFocus placeholder="寫下你的意見…（支援 Markdown）" value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") { e.stopPropagation(); onCancel(); }
            else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); }
          }} />
        <div className="lc-acts">
          <button className="btn" onClick={onCancel}>取消</button>
          <button className="btn pri" disabled={busy || !text.trim()} onClick={send}>留言</button>
        </div>
      </div>
    </div>
  );
}
