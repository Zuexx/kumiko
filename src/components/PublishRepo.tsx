import { useEffect, useRef, useState } from "react";
import { api, type GhState } from "../ipc/api";
import { baseName, ghName, newRepoErr, remoteUrlError, suggestName } from "../newRepo";
import { tr } from "../i18n";

export interface PublishRepoProps {
  root: string;
  branch: string;
  /** 還沒有提交時只設 origin，不推送 */
  hasCommits: boolean;
  gh: GhState | null;
  active: boolean;
  onDone: (msg: string) => void;
  onClose: () => void;
  /** 打開設定頁的帳號分類 */
  onSettings: () => void;
}

type Mode = "github" | "url";
type StepKey = "create" | "push";
interface Step { key: StepKey; label: string; state: "wait" | "run" | "ok" | "err" }

/** 推送時發現沒有遠端：在 GitHub 建立後推上去，或填一個現有的網址。 */
export function PublishRepo({ root, branch, hasCommits, gh, active, onDone, onClose, onSettings }: PublishRepoProps) {
  const login = gh?.active ?? null;
  const local = baseName(root);
  const [mode, setMode] = useState<Mode>(login ? "github" : "url");
  const [owners, setOwners] = useState<string[]>(login ? [login] : []);
  const [owner, setOwner] = useState(login ?? "");
  const [priv, setPriv] = useState(true);
  const [ghNm, setGhNm] = useState<string | null>(null);
  const [desc, setDesc] = useState("");
  const [free, setFree] = useState<boolean | null>(null);
  const [url, setUrl] = useState("");
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [err, setErr] = useState("");
  const made = useRef<string | null>(null);

  const remoteName = ghNm ?? ghName(local);
  const github = mode === "github" && !!login;
  const busy = !!steps && steps.some((s) => s.state === "run");
  const close = () => { if (!busy) onClose(); };
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    if (!login) return;
    let alive = true;
    api.ghNewRepoOwners().then((o) => { if (alive) { setOwners(o.owners); setOwner(o.login); } }).catch(() => {});
    return () => { alive = false; };
  }, [login]);

  // GitHub 名稱有沒有被用：停下來 400ms 才查；查不到就先放行，建立時 GitHub 會再擋
  useEffect(() => {
    setFree(null);
    if (!github || !owner || !remoteName) return;
    let alive = true;
    const t = setTimeout(() => { api.ghRepoNameFree(owner, remoteName).then((f) => alive && setFree(f)).catch(() => alive && setFree(true)); }, 400);
    return () => { alive = false; clearTimeout(t); };
  }, [github, owner, remoteName]);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); closeRef.current(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active]);

  const ghErr = !github ? null : !remoteName ? tr("請輸入 GitHub 上的名稱") : free === false ? newRepoErr("NEW_REPO_TAKEN") : null;
  const urlErr = mode === "url" && url ? remoteUrlError(url) : null;
  const blocked = github ? !!ghErr || free === null : !!remoteUrlError(url);

  const run = async (list: Step[]) => {
    const set = (k: StepKey, state: Step["state"]) => { list = list.map((s) => (s.key === k ? { ...s, state } : s)); setSteps(list); };
    setErr("");
    for (const s of list) {
      if (s.state === "ok") continue;
      set(s.key, "run");
      try {
        if (s.key === "create") made.current = await api.ghCreateRepo(owner, remoteName, priv, desc);
        else await api.newRepoPublish(root, made.current!, branch);
        set(s.key, "ok");
      } catch (e) {
        set(s.key, "err");
        setErr(newRepoErr(String(e)));
        return;
      }
    }
    onDone(hasCommits ? tr("已推送到 origin/{branch}", { branch }) : tr("已設定 origin；還沒有提交，之後再推送"));
  };
  const go = () => {
    if (blocked) return;
    const list: Step[] = [];
    if (github) list.push({ key: "create", label: tr("在 GitHub 建立 {owner}/{remoteName}", { owner, remoteName }), state: "wait" });
    else made.current = url.trim();
    list.push({ key: "push", label: hasCommits ? tr("設定 origin，推送 {branch}", { branch }) : tr("設定 origin"), state: "wait" });
    void run(list);
  };

  let body;
  if (steps) {
    const created = steps[0].key === "create" && steps[0].state === "ok";
    body = (
      <>
        <h3>{err ? tr("沒有推送") : tr("推送中…")}</h3>
        <ul className="nr-prog">
          {steps.map((s) => <li key={s.key} className={s.state}><i>{{ ok: "✓", run: "●", err: "✕", wait: "○" }[s.state]}</i>{s.label}</li>)}
        </ul>
        {err && <div className="nr-err">{err}{created && <><br />{tr("GitHub 上的儲存庫已經建好了，再試一次只會重新推送。")}</>}</div>}
        <div className="da">
          {busy ? <span className="msg">{tr("推送中不能取消，通常幾秒就好")}</span> : (
            <>
              <span className="msg" />
              {created ? <button className="btn" onClick={onClose}>{tr("關閉")}</button> : <button className="btn" onClick={() => setSteps(null)}>{tr("回去修改")}</button>}
              <button className="btn pri" onClick={() => void run(steps)}>{tr("再試一次")}</button>
            </>
          )}
        </div>
      </>
    );
  } else {
    body = (
      <>
        <h3>{tr("這個儲存庫還沒有遠端")}</h3>
        <p className="nr-lead">{tr("要推送 {branch}，先決定要推到哪裡。設好後會成為 origin，之後按推送就直接推。", { branch })}</p>
        <div className="seg nr-mode">
          <span className={mode === "github" ? "on" : ""} onClick={() => setMode("github")}>{tr("在 GitHub 建立")}</span>
          <span className={mode === "url" ? "on" : ""} onClick={() => setMode("url")}>{tr("填入現有網址")}</span>
        </div>
        {mode === "github" && !login && (
          <div className="nr-noacct">
            {tr("登入 GitHub 後可以直接在這裡建立。")}<button className="lnk" onClick={() => { onClose(); onSettings(); }}>{tr("到設定 → 帳號登入")}</button>
          </div>
        )}
        {github && (
          <>
            <div className="row2">
              <div className="fld">
                <label>{tr("擁有者")}</label>
                <select value={owner} onChange={(e) => setOwner(e.target.value)}>
                  {owners.map((o) => <option key={o} value={o}>{o === login ? tr("{o}（個人）", { o }) : tr("{o}（組織）", { o })}</option>)}
                </select>
              </div>
              <div className="fld">
                <label>{tr("能見度")}</label>
                <div className="seg">
                  <span className={priv ? "on" : ""} onClick={() => setPriv(true)}>{tr("私有")}</span>
                  <span className={priv ? "" : "on"} onClick={() => setPriv(false)}>{tr("公開")}</span>
                </div>
              </div>
            </div>
            <div className="fld">
              <label>{tr("GitHub 上的名稱")}</label>
              <input autoFocus value={remoteName} spellCheck={false} className={ghErr ? "bad" : ""} onChange={(e) => setGhNm(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && go()} />
              {ghErr ? (
                <span className="sub err">{ghErr}{free === false && <> {tr("建議：")}<button className="lnk" onClick={() => setGhNm(suggestName(remoteName))}>{suggestName(remoteName)}</button></>}</span>
              ) : (
                <span className="sub">{free === null ? tr("檢查中…") : ghNm === null ? (remoteName === local ? tr("和本機名稱一樣") : tr("GitHub 只接受英數和 . _ -，其他字換成 -")) : tr("可以用")}</span>
              )}
            </div>
            <div className="fld">
              <label>{tr("說明（可不填）")}</label>
              <input value={desc} placeholder={tr("一句話說明這個專案")} onChange={(e) => setDesc(e.target.value)} />
            </div>
            <span className="sub">{tr("GitHub 上只建立空的儲存庫，再把本機的 {branch} 推上去。", { branch })}</span>
          </>
        )}
        {mode === "url" && (
          <div className="fld">
            <label>{tr("遠端網址")}</label>
            <input autoFocus value={url} spellCheck={false} placeholder="https://github.com/owner/repo.git" className={urlErr ? "bad" : ""}
              onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()} />
            {urlErr ? <span className="sub err">{urlErr}</span> : <span className="sub">{tr("要先在 GitHub、Azure DevOps 等地方建好空的儲存庫")}</span>}
          </div>
        )}
        <div className="da">
          <span className="msg">{github ? tr("用 {login} 建立", { login }) : ""}</span>
          <button className="btn" onClick={close}>{tr("取消")}</button>
          <button className="btn pri" disabled={blocked} onClick={go}>{github ? tr("建立並推送") : hasCommits ? tr("推送") : tr("設定 origin")}</button>
        </div>
      </>
    );
  }

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal clone-dlg nr" role="dialog" aria-label={tr("這個儲存庫還沒有遠端")}>{body}</div>
    </div>
  );
}
