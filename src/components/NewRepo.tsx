import { useEffect, useRef, useState, type ReactNode } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { homeDir } from "@tauri-apps/api/path";
import { api, type DirInfo, type GhState } from "../ipc/api";
import { defaultCloneRoot } from "../remoteRepos";
import { refNameError } from "../refEdit";
import { ghName, joinPath, localNameError, newRepoErr, planLines, suggestName, templateLabel, willCommit, type NewRepoView } from "../newRepo";
import { IcPlus } from "./icons";
import { tr } from "../i18n";

export interface NewRepoProps {
  view: NewRepoView;
  gh: GhState | null;
  /** 預設放在下載位置；空字串＝預設 */
  cloneRoot: string;
  onOpen: (root: string) => void;
  /** 打開設定頁的帳號分類 */
  onSettings: () => void;
}

type StepKey = "init" | "create" | "push";
interface Step { key: StepKey; label: string; state: "wait" | "run" | "ok" | "err" }

/** 建立新儲存庫：A 對話框、B 歡迎頁左欄就地展開、C 分步驟對話框；三種共用同一份表單狀態 */
export function useNewRepo({ view, gh, cloneRoot, onOpen, onSettings }: NewRepoProps) {
  const [shown, setShown] = useState(false);
  const [home, setHome] = useState("");
  useEffect(() => { homeDir().then(setHome).catch(() => {}); }, []);
  const windows = home.includes("\\");
  const defParent = cloneRoot || (home ? defaultCloneRoot(home, windows) : "");

  const [name, setName] = useState("");
  const [parent, setParent] = useState<string | null>(null);
  const [branch, setBranch] = useState("main");
  const [templates, setTemplates] = useState<string[]>([]);
  const [gitignore, setGitignore] = useState<string | null>(null);
  const [readme, setReadme] = useState(true);
  const [commitExisting, setCommitExisting] = useState(true);
  const [dir, setDir] = useState<DirInfo | null>(null);

  const login = gh?.active ?? null;
  const [ghOn, setGhOn] = useState(true);
  const [owners, setOwners] = useState<string[]>([]);
  const [owner, setOwner] = useState("");
  const [priv, setPriv] = useState(true);
  const [ghNm, setGhNm] = useState<string | null>(null);
  const [desc, setDesc] = useState("");
  const [free, setFree] = useState<boolean | null>(null);

  const [step, setStep] = useState(0);
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [err, setErr] = useState("");
  const made = useRef<{ path: string; url: string | null; committed: boolean } | null>(null);

  const base = parent ?? defParent;
  const path = name.trim() && base ? joinPath(base, name.trim(), windows) : "";
  const github = !!login && ghOn;
  const remoteName = ghNm ?? ghName(name);

  const start = () => {
    setName(""); setParent(null); setBranch("main"); setGitignore(null); setReadme(true); setCommitExisting(true); setDir(null);
    setGhOn(true); setPriv(true); setGhNm(null); setDesc(""); setFree(null);
    setStep(0); setSteps(null); setErr(""); made.current = null;
    setShown(true);
  };
  const busy = !!steps && steps.some((s) => s.state === "run");
  const close = () => { if (!busy) setShown(false); };
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    if (!shown || templates.length) return;
    api.gitignoreTemplates().then(setTemplates).catch(() => {});
  }, [shown, templates.length]);

  // 擁有者清單：每次打開重抓（組織可能變了）
  useEffect(() => {
    if (!shown || !login) return;
    setOwners([login]); setOwner(login);
    let alive = true;
    api.ghNewRepoOwners().then((o) => { if (alive) { setOwners(o.owners); setOwner(o.login); } }).catch(() => {});
    return () => { alive = false; };
  }, [shown, login]);

  // 資料夾狀態：路徑停下來 250ms 才查
  useEffect(() => {
    setDir(null);
    if (!shown || !path) return;
    let alive = true;
    const t = setTimeout(() => { api.newRepoDir(path).then((d) => alive && setDir(d)).catch(() => {}); }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [shown, path]);

  // GitHub 名稱有沒有被用：停下來 400ms 才查；查不到就先放行，建立時 GitHub 會再擋
  useEffect(() => {
    setFree(null);
    if (!shown || !github || !owner || !remoteName) return;
    let alive = true;
    const t = setTimeout(() => { api.ghRepoNameFree(owner, remoteName).then((f) => alive && setFree(f)).catch(() => alive && setFree(true)); }, 400);
    return () => { alive = false; clearTimeout(t); };
  }, [shown, github, owner, remoteName]);

  useEffect(() => {
    if (!shown) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); closeRef.current(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shown]);

  const nameErr = name ? localNameError(name) : null;
  const dirErr = dir?.isRepo ? newRepoErr("NEW_REPO_IS_REPO") : null;
  const branchErr = refNameError(branch, [], "branch");
  const localErr = localNameError(name) || dirErr || branchErr || (!dir && path ? "…" : null);
  const ghErr = !github ? null : !remoteName ? tr("請輸入 GitHub 上的名稱") : free === false ? newRepoErr("NEW_REPO_TAKEN") : null;
  const blocked = !!localErr || !!ghErr || (github && free === null);

  const plan = dir && path ? planLines({
    path, branch, gitignore, readme, dir, commitExisting,
    github: github ? { owner, name: remoteName, private: priv } : null,
  }) : [];

  const pickParent = async () => {
    const d = await open({ directory: true, title: tr("選擇放在哪裡"), defaultPath: base || undefined });
    if (typeof d === "string") setParent(d);
  };

  /** 從第一個還沒成功的步驟往下做；失敗停在那一步 */
  const run = async (list: Step[]) => {
    const set = (k: StepKey, state: Step["state"]) => { list = list.map((s) => (s.key === k ? { ...s, state } : s)); setSteps(list); };
    setErr("");
    for (const s of list) {
      if (s.state === "ok") continue;
      set(s.key, "run");
      try {
        if (s.key === "init") {
          const r = await api.newRepoInit({ path, name: name.trim(), branch, gitignore, readme, commitExisting });
          made.current = { path: r.path, url: null, committed: r.committed };
        } else if (s.key === "create") {
          made.current!.url = await api.ghCreateRepo(owner, remoteName, priv, desc);
        } else {
          await api.newRepoPublish(made.current!.path, made.current!.url!, branch);
        }
        set(s.key, "ok");
      } catch (e) {
        set(s.key, "err");
        setErr(newRepoErr(String(e)));
        return;
      }
    }
    const p = made.current!.path;
    setShown(false);
    onOpen(p);
  };
  const go = () => {
    if (blocked) return;
    const commit = dir ? willCommit({ dir, readme, gitignore, commitExisting }) : false;
    const list: Step[] = [{ key: "init", label: dir?.exists ? tr("建立儲存庫") : tr("建立資料夾與儲存庫"), state: "wait" }];
    if (github) {
      list.push({ key: "create", label: tr("在 GitHub 建立 {owner}/{remoteName}", { owner, remoteName }), state: "wait" });
      list.push({ key: "push", label: commit ? tr("設定 origin，推送 {branch}", { branch }) : tr("設定 origin"), state: "wait" });
    }
    void run(list);
  };

  // ---------- 畫面片段 ----------

  const cut = path.length - name.trim().length;
  const local = (
    <>
      <div className="fld">
        <label>{tr("名稱")}</label>
        <input autoFocus value={name} spellCheck={false} placeholder="my-project" className={nameErr ? "bad" : ""}
          onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && view === "A" && go()} />
        {nameErr && <span className="sub err">{nameErr}</span>}
      </div>
      <div className="fld">
        <label>{tr("放在")}</label>
        <div className="path">
          <div className="in" title={path || base}>{path ? <><span>{path.slice(0, cut)}</span><b>{path.slice(cut)}</b></> : <span>{base}</span>}</div>
          <button className="btn" onClick={() => void pickParent()}>{tr("選擇…")}</button>
        </div>
        {dirErr ? <span className="sub err">{dirErr}<button className="lnk" onClick={() => { setShown(false); onOpen(path); }}>{tr("開啟它")}</button></span>
          : dir && dir.files > 0 ? <span className="sub warn">{tr("這個資料夾已經有 {n} 個檔案，但還不是 git 儲存庫。會直接在這裡建立，原本的檔案不會動。", { n: dir.files >= 10000 ? "10000+" : dir.files })}</span>
          : dir?.exists ? <span className="sub">{tr("資料夾已存在而且是空的，直接用它")}</span>
          : <span className="sub">{parent ? tr("只有這次放在這裡；預設位置不變") : tr("預設放在下載位置（設定 → 帳號）")}</span>}
      </div>
      {dir && dir.files > 0 && (
        <Check on={commitExisting} set={setCommitExisting} title={tr("把現有檔案做成第一筆提交")} sub={tr("不勾的話只建立空的儲存庫，檔案都留在「變更」等你自己挑")} />
      )}
      <div className="row2">
        <div className="fld">
          <label>{tr("主要分支名稱")}</label>
          <input value={branch} spellCheck={false} className={branchErr ? "bad" : ""} onChange={(e) => setBranch(e.target.value)} />
          {branchErr && <span className="sub err">{branchErr}</span>}
        </div>
        <div className="fld">
          <label>{tr("忽略清單（.gitignore）")}</label>
          <select value={gitignore ?? ""} onChange={(e) => setGitignore(e.target.value || null)}>
            <option value="">{tr("不要")}</option>
            {templates.map((t) => <option key={t} value={t}>{templateLabel(t)}</option>)}
          </select>
        </div>
      </div>
      {!(dir && dir.files > 0) && <Check on={readme} set={setReadme} title={tr("加一份 README.md")} sub={tr("只有標題一行，第一筆提交才有東西")} />}
    </>
  );

  const cloudBody = (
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
        <input value={remoteName} spellCheck={false} className={ghErr && ghErr !== "…" ? "bad" : ""} onChange={(e) => setGhNm(e.target.value)} />
        {ghErr ? (
          <span className="sub err">{ghErr}{free === false && <> {tr("建議：")}<button className="lnk" onClick={() => setGhNm(suggestName(remoteName))}>{suggestName(remoteName)}</button></>}</span>
        ) : (
          <span className="sub">{free === null ? tr("檢查中…") : ghNm === null ? (remoteName === name.trim() ? tr("和本機名稱一樣") : tr("GitHub 只接受英數和 . _ -，其他字換成 -")) : tr("可以用")}</span>
        )}
      </div>
      <div className="fld">
        <label>{tr("說明（可不填）")}</label>
        <input value={desc} placeholder={tr("一句話說明這個專案")} onChange={(e) => setDesc(e.target.value)} />
      </div>
      <span className="sub">{tr("GitHub 上只建立空的儲存庫，README 和忽略清單由本機推上去。")}</span>
    </>
  );

  const cloud = (title: string, sub: string) => !login ? (
    <div className="nr-noacct">
      {tr("登入 GitHub 後可以順便把它放上去。")}<button className="lnk" onClick={() => { setShown(false); onSettings(); }}>{tr("到設定 → 帳號登入")}</button>
    </div>
  ) : (
    <>
      <Check on={ghOn} set={setGhOn} title={title} sub={sub} />
      {ghOn && <div className="nr-sub">{cloudBody}</div>}
    </>
  );

  const planBox = plan.length > 0 && <ol className="nr-plan">{plan.map((l) => <li key={l}>{l}</li>)}</ol>;

  const runBox = steps && (
    <>
      <h3>{err ? (steps[0].state === "ok" ? tr("大部分建立好了") : tr("沒有建立")) : tr("建立中…")}</h3>
      <ul className="nr-prog">
        {steps.map((s) => <li key={s.key} className={s.state}><i>{{ ok: "✓", run: "●", err: "✕", wait: "○" }[s.state]}</i>{s.label}</li>)}
      </ul>
      {err && <div className="nr-err">{err}{steps[0].state === "ok" && steps.length > 1 && <><br />{tr("本機儲存庫已經建立好了，可以先開啟，之後再推送。")}</>}</div>}
      <div className="da">
        {busy ? <span className="msg">{tr("建立中不能取消，通常幾秒就好")}</span> : (
          <>
            <span className="msg" />
            {steps[0].state === "ok"
              ? <button className="btn" onClick={() => { const p = made.current!.path; setShown(false); onOpen(p); }}>{tr("開啟儲存庫")}</button>
              : <button className="btn" onClick={() => setSteps(null)}>{tr("回去修改")}</button>}
            <button className="btn pri" onClick={() => void run(steps)}>{tr("再試一次")}</button>
          </>
        )}
      </div>
    </>
  );

  const doneLabel = github ? tr("建立並推送") : tr("建立");
  const actions = (
    <div className="da">
      <span className="msg">{github && login ? tr("用 {login} 建立", { login }) : ""}</span>
      <button className="btn" onClick={close}>{tr("取消")}</button>
      <button className="btn pri" disabled={blocked} onClick={go}>{doneLabel}</button>
    </div>
  );

  let body: ReactNode;
  if (runBox) body = runBox;
  else if (view === "C") {
    const names = [tr("本機"), tr("雲端"), tr("確認")];
    const okStep = step === 0 ? !localErr : step === 1 ? !ghErr && !(github && free === null) : !blocked;
    body = (
      <>
        <h3>{tr("建立新儲存庫")}</h3>
        <div className="nr-steps">{names.map((n, i) => <span key={n} className={i === step ? "on" : i < step ? "done" : ""}>{i + 1}. {n}</span>)}</div>
        {step === 0 ? local : step === 1 ? cloud(tr("放到 GitHub"), tr("不放也可以，之後在儲存庫裡隨時能加遠端")) : <><span className="sub">{tr("按下建立後會：")}</span>{planBox}</>}
        <div className="da">
          <span className="msg" />
          {step ? <button className="btn" onClick={() => setStep(step - 1)}>{tr("上一步")}</button> : <button className="btn" onClick={close}>{tr("取消")}</button>}
          {step < 2
            ? <button className="btn pri" disabled={!okStep} onClick={() => setStep(step + 1)}>{tr("下一步")}</button>
            : <button className="btn pri" disabled={blocked} onClick={go}>{doneLabel}</button>}
        </div>
      </>
    );
  } else {
    body = (
      <>
        {view === "A" && <><h3>{tr("建立新儲存庫")}</h3><p className="nr-lead">{tr("在電腦上建立一個新的 git 儲存庫，可以順便放到 GitHub。")}</p></>}
        {local}
        {cloud(tr("同時在 GitHub 建立並推送"), tr("用目前帳號 {v}", { v: login ?? "" }))}
        {view === "A" && planBox}
        {actions}
      </>
    );
  }

  const layer = shown && view !== "B" ? (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal clone-dlg nr" role="dialog" aria-label={tr("建立新儲存庫")}>{body}</div>
    </div>
  ) : null;
  const inline = shown && view === "B" ? <div className="clone-dlg nr nr-inline" role="region" aria-label={tr("建立新儲存庫")}>{body}</div> : null;

  return { start, shown, layer, inline, button: <NewRepoButton on={shown} onClick={start} /> };
}

function NewRepoButton({ on, onClick }: { on: boolean; onClick: () => void }) {
  return <button className={`btn${on ? " hl" : ""}`} onClick={onClick}><IcPlus />{tr("建立新儲存庫…")}</button>;
}

function Check({ on, set, title, sub }: { on: boolean; set: (v: boolean) => void; title: string; sub?: string }) {
  return (
    <label className="nr-chk">
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
      <span>{title}{sub && <small>{sub}</small>}</span>
    </label>
  );
}
