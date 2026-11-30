import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, type UpdateInfo } from "../ipc/api";
import { CHECK_EVERY_MS, errorText, notesList, progressText } from "../update";
import { tr } from "../i18n";

// 自動更新：開 app 後在背景檢查（之後每 6 小時），有新版時工具列出現標籤，點了開對話框。
// 背景檢查失敗不提示；「關於」手動檢查才顯示原因。

type State =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "latest" }
  | { kind: "available"; info: UpdateInfo; error?: string }
  | { kind: "downloading"; info: UpdateInfo; done: number; total: number | null }
  | { kind: "error"; code: string };

interface Ctx {
  state: State;
  check: (manual: boolean) => void;
  install: () => void;
  open: () => void;
}

const UpdateCtx = createContext<Ctx>({ state: { kind: "idle" }, check: () => {}, install: () => {}, open: () => {} });

export function UpdateProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ kind: "idle" });
  const [dialog, setDialog] = useState(false);
  const busy = useRef(false);
  const cur = useRef(state);
  cur.current = state;

  const check = useCallback((manual: boolean) => {
    // 下載中或正在檢查就不再查
    if (busy.current || cur.current.kind === "downloading") return;
    busy.current = true;
    if (manual) setState({ kind: "checking" });
    api.updateCheck()
      .then((info) => setState(info ? { kind: "available", info } : { kind: "latest" }))
      .catch((e) => { if (manual) setState({ kind: "error", code: String(e) }); })
      .finally(() => { busy.current = false; });
  }, []);

  const install = useCallback(() => {
    const s = cur.current;
    if (s.kind !== "available") return;
    setState({ kind: "downloading", info: s.info, done: 0, total: null });
    setDialog(true);
    // 成功時 app 會重開（Windows 由安裝程式關掉），所以只處理失敗
    api.updateInstall().catch((e) => setState({ kind: "available", info: s.info, error: errorText(String(e)) }));
  }, []);

  useEffect(() => {
    const un = listen<{ done: number; total: number | null }>("update-progress", ({ payload }) =>
      setState((s) => (s.kind === "downloading" ? { ...s, done: payload.done, total: payload.total } : s)));
    const first = setTimeout(() => check(false), 5000);
    const every = setInterval(() => check(false), CHECK_EVERY_MS);
    return () => { void un.then((f) => f()); clearTimeout(first); clearInterval(every); };
  }, [check]);

  return (
    <UpdateCtx.Provider value={{ state, check, install, open: () => setDialog(true) }}>
      {children}
      {dialog && <UpdateDialog state={state} onInstall={install} onClose={() => setDialog(false)} />}
    </UpdateCtx.Provider>
  );
}

export const useUpdate = () => useContext(UpdateCtx);

/** 工具列右側的「新版 x.y.z」標籤；沒有新版時不顯示 */
export function UpdatePill() {
  const { state, open } = useUpdate();
  if (state.kind !== "available" && state.kind !== "downloading") return null;
  return <button className="update-pill" onClick={open}>{tr("新版 {version}", { version: state.info.version })}</button>;
}

function Progress({ done, total }: { done: number; total: number | null }) {
  return (
    <>
      <div className="update-bar"><i style={{ width: total ? `${Math.min(100, (done / total) * 100)}%` : "0%" }} /></div>
      <div className="dsub">{progressText(done, total)}{tr(" · 裝好後會自動重新開啟")}</div>
    </>
  );
}

function UpdateDialog({ state, onInstall, onClose }: { state: State; onInstall: () => void; onClose: () => void }) {
  const downloading = state.kind === "downloading";
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !downloading) { e.preventDefault(); e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [downloading, onClose]);
  if (state.kind !== "available" && state.kind !== "downloading") return null;
  const notes = notesList(state.info.notes);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && !downloading && onClose()}>
      <div className="mconfirm a update-dlg" role="dialog" aria-label={tr("更新 Kumiko")}>
        {downloading ? (
          <>
            <div className="mtitle">{tr("正在更新到 {version}", { version: state.info.version })}</div>
            <Progress done={state.done} total={state.total} />
          </>
        ) : (
          <>
            <div className="mtitle">{tr("有新版 Kumiko")}</div>
            <div className="dsub">{tr("目前 {cur} → {next}", { cur: state.info.current, next: state.info.version })}</div>
            {notes.length > 0 && <ul className="update-notes">{notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
            {state.error && <div className="update-err">{state.error}</div>}
            <div className="macts">
              <button className="btn" onClick={onClose}>{tr("稍後")}</button>
              <button className="btn pri" onClick={onInstall}>{state.error ? tr("重試") : tr("更新並重新開啟")}</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** 「關於」視窗裡的更新區：手動檢查、結果與錯誤原因 */
export function AboutUpdate() {
  const { state, check, install } = useUpdate();
  let line: ReactNode = null;
  if (state.kind === "checking") line = <div className="dsub">{tr("檢查中…")}</div>;
  else if (state.kind === "latest") line = <div className="dsub">{tr("已經是最新版")}</div>;
  else if (state.kind === "error") line = <div className="update-err">{errorText(state.code)}</div>;
  else if (state.kind === "downloading") line = <Progress done={state.done} total={state.total} />;
  else if (state.kind === "available") line = (
    <div className="about-acts">
      <span className="update-new">{tr("有新版 {version}", { version: state.info.version })}</span>
      <button className="btn pri" onClick={install}>{tr("更新並重新開啟")}</button>
    </div>
  );
  return (
    <div className="about-update">
      {line}
      {state.kind !== "downloading" && state.kind !== "available" && (
        <button className="btn" disabled={state.kind === "checking"} onClick={() => check(true)}>{tr("檢查更新")}</button>
      )}
    </div>
  );
}
