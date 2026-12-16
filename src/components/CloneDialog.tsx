import { useRef, useState } from "react";
import { useBackendEvent } from "../hooks/useBackendEvent";
import { useUnmount } from "../hooks/useUnmount";
import { useWindowEvent } from "../hooks/useWindowEvent";
import { pickFolder } from "../ipc/native";
import { commands } from "../ipc/bindings";
import type { CloneProgress, RemoteRepo } from "../ipc/types";
import { errWithAccount } from "../accounts";
import { tr } from "../i18n";

interface Props {
  repo: RemoteRepo;
  dest: string;
  windows: boolean;
  login: string | null;
  onClose: () => void;
  onDone: (dest: string) => Promise<void>;
}

const overall = (p: CloneProgress) => Math.round(p.phase === "receiving" ? p.percent * 0.85 : 85 + p.percent * 0.15);

export function CloneDialog({ repo, dest, windows, login, onClose, onDone }: Props) {
  const [custom, setCustom] = useState<string | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState("");
  const job = useRef<string | null>(null);
  const last = useRef(-1);
  const target = custom ?? dest;
  const busy = pct !== null;

  useBackendEvent("cloneProgress", (p) => {
    if (p.job !== job.current) return;
    const n = overall(p);
    if (n !== last.current) { last.current = n; setPct(n); }
  });

  useUnmount(() => {
    const j = job.current;
    job.current = null;
    if (j) void commands.cloneCancel(j).catch(() => {});
  });

  const close = () => onClose();
  const box = useRef<HTMLDivElement>(null);
  useWindowEvent("keydown", (e) => {
    if (e.key !== "Escape" || box.current?.closest("[inert]")) return;
    e.preventDefault(); close();
  });

  const pick = async () => {
    const dir = await pickFolder({ title: tr("選擇放在哪裡"), defaultPath: target });
    if (dir !== null) { setCustom(`${dir.replace(/[\\/]+$/, "")}${windows ? "\\" : "/"}${repo.name}`); setErr(""); }
  };

  const go = async () => {
    const id = `clone-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    job.current = id; last.current = 0;
    setErr(""); setPct(0);
    try {
      const d = await commands.cloneRepo(id, repo.cloneUrl, target);
      if (job.current !== id) return;
      job.current = null;
      setPct(100); setDone(true);
      await onDone(d);
    } catch (e) {
      if (job.current !== id) return;
      job.current = null;
      setPct(null);
      const code = String(e);
      if (code !== "CANCELLED") setErr(code === "CLONE_EXISTS" ? tr("這個位置已經有東西，請選別的位置") : errWithAccount(code, login));
    }
  };
  const stop = () => { if (job.current) void commands.cloneCancel(job.current).catch(() => {}); };

  const cut = target.length - repo.name.length;
  const who = repo.service !== "github" ? tr("用 {owner} 的權杖下載", { owner: repo.owner }) : login ? tr("用 {login} 下載", { login }) : "";

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal clone-dlg" ref={box} role="dialog" aria-label={repo.service === "gitlab" ? tr("下載 {owner}/{name}", { owner: repo.project ?? "", name: repo.name }) : tr("下載 {owner}/{name}", { owner: repo.owner, name: repo.name })}>
        <h3><SvcLogo service={repo.service} size={22} />{tr("下載 {owner}/{name}", { owner: repo.owner, name: repo.name })}</h3>
        <div className="fld">
          <label>{tr("放在")}</label>
          <div className="path">
            <div className="in" title={target}><span>{target.slice(0, cut)}</span><b>{target.slice(cut)}</b></div>
            <button className="btn" disabled={busy} onClick={() => void pick()}>{tr("選別的位置…")}</button>
          </div>
          {custom && <span className="sub">{tr("只有這次放在這裡；預設位置不變")}</span>}
        </div>
        {busy && (
          <div className="fld">
            <div className="row2"><span className="sub">{done ? tr("完成，正在開啟") : tr("正在下載…")}</span><span className="sub pct">{pct}%</span></div>
            <div className="bar"><i style={{ width: `${pct}%` }} /></div>
          </div>
        )}
        <div className="da">
          <span className={`msg${err ? " err" : ""}`}>{err || who}</span>
          {busy ? <button className="btn" disabled={done} onClick={stop}>{tr("停止")}</button> : <button className="btn" onClick={close}>{tr("取消")}</button>}
          <button className="btn pri" disabled={busy} onClick={() => void go()}>{tr("下載並開啟")}</button>
        </div>
      </div>
    </div>
  );
}

const LOGO = { github: ["lg-gh", "GH"], ado: ["lg-az", "Az"], gitlab: ["lg-gl", "GL"] } as const;

export function SvcLogo({ service, size }: { service: "github" | "ado" | "gitlab"; size: number }) {
  const [cls, text] = LOGO[service];
  return (
    <span className={`svc-logo ${cls}`} style={{ width: size, height: size, fontSize: Math.round(size * 0.45) }}>
      {text}
    </span>
  );
}
