import { useState } from "react";
import { openExternal } from "../ipc/native";
import { commands } from "../ipc/bindings";
import type { Account } from "../ipc/types";
import type { DialogSpec } from "./ui";
import { adoErrText, expiryState } from "../accounts";
import { alreadyConnected, GITLAB_COM, gitlabAccounts, hostLabel, normalizeGitlabHost, parseAliases, tokenPageUrl } from "../gitlab";
import { tr, trn } from "../i18n";

type Form = { kind: "connect"; host: string | null } | { kind: "aliases"; host: string } | null;

export function GitlabCard({ all, reload, setDialog }: { all: Account[]; reload: () => void; setDialog: (d: DialogSpec) => void }) {
  const accounts = gitlabAccounts(all);
  const [form, setForm] = useState<Form>(null);
  const [err, setErr] = useState("");
  const done = () => { setForm(null); setErr(""); reload(); };

  const remove = (a: Account) => setDialog({
    kind: "confirm", danger: true, ok: tr("移除"),
    title: tr("移除 GitLab 主機 {host}？", { host: hostLabel(a.org) }), text: tr("儲存在系統鑰匙圈的權杖也會一併刪除；之後要再用得重新連接。"),
    onOk: async () => {
      try { await commands.accountRemove("gitlab", a.org); } catch (e) { setErr(adoErrText(String(e))); return; }
      done();
    },
  });

  return (
    <div className="svc" data-testid="gitlab-card">
      <div className="svc-hd">
        <span className="logo lg-gl">GL</span>
        <div className="nm"><b>GitLab</b><span className="sub">{tr("用個人存取權杖（PAT）連接，公司自架的主機也可以")}</span></div>
        <div className="r">
          {accounts.length === 0 && !form && <><span className="tag off">{tr("未連接")}</span><button className="btn pri" onClick={() => setForm({ kind: "connect", host: null })}>{tr("連接")}</button></>}
          {accounts.length > 0 && !form && <button className="btn" onClick={() => setForm({ kind: "connect", host: null })}>{tr("＋ 再連一台主機")}</button>}
        </div>
      </div>
      {err && <div className="acct err">{err}</div>}
      {accounts.map((a) => (
        <GitlabRow key={a.org} a={a}
          onSwap={() => setForm({ kind: "connect", host: a.org })}
          onAliases={() => setForm({ kind: "aliases", host: a.org })}
          onRemove={() => remove(a)} />
      ))}
      {form?.kind === "connect" && (
        <GitlabForm key={form.host ?? "new"} all={all} lockedHost={form.host}
          aliases={accounts.find((a) => a.org === form.host)?.aliases ?? []}
          onCancel={() => setForm(null)} onDone={done} />
      )}
      {form?.kind === "aliases" && (
        <AliasForm key={form.host} host={form.host} aliases={accounts.find((a) => a.org === form.host)?.aliases ?? []}
          onCancel={() => setForm(null)} onDone={done} />
      )}
    </div>
  );
}

function GitlabRow({ a, onSwap, onAliases, onRemove }: { a: Account; onSwap: () => void; onAliases: () => void; onRemove: () => void }) {
  const st = a.missing || a.invalid ? "expired" : expiryState(a.expires, new Date());
  const tag = st === "expired" ? <span className="tag bad">{tr("已失效")}</span>
    : st === "soon" ? <span className="tag warn">{tr("即將到期")}</span>
    : <span className="tag ok">{tr("已連接")}</span>;
  return (
    <div className="acct">
      <span className="mono">{hostLabel(a.org)}</span>
      <span className="sub" title={`${a.username} · ${a.name}`}>{a.username} · {a.name}</span>
      <div className="r">
        {tag}
        {a.missing
          ? <span className="sub">{tr("鑰匙圈裡沒有權杖，請換權杖")}</span>
          : a.invalid ? <span className="sub">{tr("GitLab 不接受這個權杖，請換權杖")}</span>
          : a.expires && <span className="sub">{a.expires.replace(/-/g, "/")} {st === "expired" ? tr("已到期") : tr("到期")}</span>}
        <button className="btn ghost" onClick={onSwap}>{tr("換權杖")}</button>
        <button className="btn ghost" title={a.aliases.join(", ")} onClick={onAliases}>{a.aliases.length > 0 ? tr("其他主機名稱（{n}）", { n: a.aliases.length }) : tr("其他主機名稱")}</button>
        <button className="btn ghost danger" onClick={onRemove}>{tr("移除")}</button>
      </div>
    </div>
  );
}

function aliasHelp() {
  return tr("SSH 遠端用不同的主機名稱（例如 ssh.gitlab.公司）或 ~/.ssh/config 的別名（例如 gitlab-work）時填上，可以填多個，用逗號或空白分開。");
}

function GitlabForm({ all, lockedHost, aliases: initialAliases, onCancel, onDone }: {
  all: Account[]; lockedHost: string | null; aliases: string[]; onCancel: () => void; onDone: () => void;
}) {
  const [host, setHost] = useState(lockedHost ?? GITLAB_COM);
  const [token, setToken] = useState("");
  const [aliases, setAliases] = useState(initialAliases.join(", "));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const norm = normalizeGitlabHost(host);
  const dup = lockedHost === null && alreadyConnected(all, host);
  const ready = norm !== null && token.trim() !== "" && !dup;

  const submit = async () => {
    if (!norm) return;
    setBusy(true); setErr("");
    try {
      await commands.gitlabConnect(norm, token.trim(), parseAliases(aliases), lockedHost !== null);
      setToken("");
      onDone();
    } catch (e) {
      setErr(adoErrText(String(e)));
      setBusy(false);
    }
  };

  const hint = dup ? <span className="msg bad">{adoErrText("GL_ALREADY")}</span>
    : host.trim() && !norm ? <span className="msg bad">{tr("主機網址要用 https:// 開頭，例如 https://gitlab.example.com")}</span>
    : err ? <span className="msg bad">{err}</span>
    : <span className="msg sub">{tr("按「連接」會先試著讀一次你的帳號資料，確認權杖可用")}</span>;

  return (
    <div className="form">
      <div className="fld">
        <label>{tr("主機網址")}</label>
        <input value={host} disabled={lockedHost !== null || busy} placeholder="https://gitlab.example.com" spellCheck={false} onChange={(e) => setHost(e.target.value)} />
      </div>
      <div className="fld">
        <label>{tr("個人存取權杖（PAT）")}</label>
        <input type="password" autoComplete="off" value={token} disabled={busy} onChange={(e) => setToken(e.target.value)} />
      </div>
      <details className="adv" open={initialAliases.length > 0 || undefined}>
        <summary>{tr("進階")}</summary>
        <div className="fld">
          <label>{tr("其他主機名稱（選填）")}</label>
          <input value={aliases} disabled={busy} placeholder="gitlab-work, ssh.gitlab.example.com" spellCheck={false} onChange={(e) => setAliases(e.target.value)} />
          <span className="sub">{aliasHelp()}</span>
        </div>
      </details>
      <div className="scopes">
        {tr("到 GitLab 產生一組權杖：")}
        {norm
          ? <a className="ln" onClick={() => void openExternal(tokenPageUrl(norm))}>{tr("開啟 {host} 的權杖頁面 ↗", { host: hostLabel(norm) })}</a>
          : <span className="sub">{tr("先填上主機網址")}</span>}
        <br />
        {trn("需要勾選的權限：{api}（留言、核准、合併都要用到；只勾 read_api 不夠）", { api: <b>api</b> })}<br />
        <span className="sub">{tr("權杖存在系統的鑰匙圈，不會寫進設定檔。到期日會從 GitLab 讀取，到期前 14 天會提醒你換新的。")}</span>
      </div>
      <div className="acts">
        {hint}
        <button className="btn" onClick={onCancel} disabled={busy}>{tr("取消")}</button>
        <button className="btn pri" onClick={submit} disabled={!ready || busy}>{busy ? tr("連接中…") : tr("連接")}</button>
      </div>
    </div>
  );
}

function AliasForm({ host, aliases, onCancel, onDone }: { host: string; aliases: string[]; onCancel: () => void; onDone: () => void }) {
  const [text, setText] = useState(aliases.join(", "));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const save = async () => {
    setBusy(true); setErr("");
    try { await commands.gitlabSetAliases(host, parseAliases(text)); onDone(); } catch (e) { setErr(adoErrText(String(e))); setBusy(false); }
  };
  return (
    <div className="form">
      <div className="fld">
        <label>{tr("{host} 的其他主機名稱", { host: hostLabel(host) })}</label>
        <input value={text} disabled={busy} placeholder="gitlab-work, ssh.gitlab.example.com" spellCheck={false} onChange={(e) => setText(e.target.value)} />
        <span className="sub">{aliasHelp()}</span>
      </div>
      <div className="acts">
        {err ? <span className="msg bad">{err}</span> : <span />}
        <button className="btn" onClick={onCancel} disabled={busy}>{tr("取消")}</button>
        <button className="btn pri" onClick={() => void save()} disabled={busy}>{tr("儲存")}</button>
      </div>
    </div>
  );
}
