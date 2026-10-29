import { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { api, type Account } from "../api";
import { Dialog, type DialogSpec } from "./ui";
import { adoErrText, expiryState, tokenPageUrl } from "../accounts";

/** 表單開著時的對象：null＝收起；org 為 null＝新連接，否則是替該組織換權杖（組織欄鎖定） */
type FormTarget = { org: string | null } | null;

/** 設定頁「帳號」：GitHub（只說明）、Azure DevOps（PAT 連接）、其他服務之後做 */
export function AccountsSection() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [listErr, setListErr] = useState("");
  const [form, setForm] = useState<FormTarget>(null);
  const [dialog, setDialog] = useState<DialogSpec | null>(null);

  const reload = () => api.accountsList().then((l) => { setAccounts(l); setListErr(""); }).catch((e) => setListErr(adoErrText(String(e))));
  useEffect(() => { void reload(); }, []);

  const remove = (org: string) => setDialog({
    kind: "confirm", danger: true, ok: "移除",
    title: `移除組織 ${org}？`, text: "儲存在系統鑰匙圈的權杖也會一併刪除；之後要再用得重新連接。",
    onOk: async () => {
      try { await api.accountRemove(org); } catch (e) { setListErr(adoErrText(String(e))); return; }
      void reload();
    },
  });

  return (
    <div className="accts">
      <div className="svc">
        <div className="svc-hd">
          <span className="logo lg-gh">GH</span>
          <div className="nm"><b>GitHub</b><span className="sub">透過 gh 指令列工具</span></div>
          <div className="r"><span className="sub">請在終端機用 gh auth login 登入</span></div>
        </div>
      </div>

      <div className="svc">
        <div className="svc-hd">
          <span className="logo lg-az">Az</span>
          <div className="nm"><b>Azure DevOps</b><span className="sub">用個人存取權杖（PAT）連接</span></div>
          <div className="r">
            {accounts.length === 0 && !form && <><span className="tag off">未連接</span><button className="btn pri" onClick={() => setForm({ org: null })}>連接</button></>}
            {accounts.length > 0 && !form && <button className="btn" onClick={() => setForm({ org: null })}>＋ 再連一個組織</button>}
          </div>
        </div>
        {listErr && <div className="acct err">{listErr}</div>}
        {accounts.map((a) => (
          <AccountRow key={a.org} a={a} onSwap={() => setForm({ org: a.org })} onRemove={() => remove(a.org)} />
        ))}
        {form && (
          <TokenForm
            key={form.org ?? "new"}
            lockedOrg={form.org}
            onCancel={() => setForm(null)}
            onDone={() => { setForm(null); void reload(); }}
          />
        )}
      </div>

      <div className="svc dim"><div className="svc-hd"><span className="logo lg-bb">Bb</span><div className="nm"><b>Bitbucket</b><span className="sub">之後支援</span></div><div className="r"><span className="tag later">之後做</span></div></div></div>
      <div className="svc dim"><div className="svc-hd"><span className="logo lg-gl">GL</span><div className="nm"><b>GitLab</b><span className="sub">之後支援</span></div><div className="r"><span className="tag later">之後做</span></div></div></div>
      {dialog && <Dialog spec={dialog} onClose={() => setDialog(null)} />}
    </div>
  );
}

function AccountRow({ a, onSwap, onRemove }: { a: Account; onSwap: () => void; onRemove: () => void }) {
  const st = a.missing ? "expired" : expiryState(a.expires, new Date());
  const tag = st === "expired" ? <span className="tag bad">已失效</span>
    : st === "soon" ? <span className="tag warn">即將到期</span>
    : <span className="tag ok">已連接</span>;
  return (
    <div className="acct">
      <span className="mono">{a.org}</span>
      <span className="sub">{a.name} · {a.email}</span>
      <div className="r">
        {tag}
        {a.missing
          ? <span className="sub">鑰匙圈裡沒有權杖，請換權杖</span>
          : a.expires && <span className="sub">{a.expires.replace(/-/g, "/")} {st === "expired" ? "已到期" : "到期"}</span>}
        <button className="btn ghost" onClick={onSwap}>換權杖</button>
        <button className="btn ghost danger" onClick={onRemove}>移除</button>
      </div>
    </div>
  );
}

function TokenForm({ lockedOrg, onCancel, onDone }: { lockedOrg: string | null; onCancel: () => void; onDone: () => void }) {
  const [org, setOrg] = useState(lockedOrg ?? "");
  const [token, setToken] = useState("");
  const [expires, setExpires] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const orgName = org.trim();
  const ready = orgName !== "" && token.trim() !== "";

  const submit = async () => {
    setBusy(true); setErr("");
    try {
      await api.accountConnect(orgName, token.trim(), expires || null);
      setToken("");
      onDone();
    } catch (e) {
      setErr(adoErrText(String(e)));
      setBusy(false);
    }
  };

  return (
    <div className="form">
      <div className="fld">
        <label>組織</label>
        <div className="pre"><span>dev.azure.com/</span>
          <input value={org} disabled={lockedOrg !== null || busy} placeholder="例如 contoso" onChange={(e) => setOrg(e.target.value)} />
        </div>
      </div>
      <div className="fld">
        <label>個人存取權杖（PAT）</label>
        <input type="password" autoComplete="off" value={token} disabled={busy} onChange={(e) => setToken(e.target.value)} />
      </div>
      <div className="fld">
        <label>到期日（選填）</label>
        <input type="date" value={expires} disabled={busy} onChange={(e) => setExpires(e.target.value)} />
      </div>
      <div className="scopes">
        到 Azure DevOps 產生一組權杖：
        {orgName
          ? <a className="ln" onClick={() => void openUrl(tokenPageUrl(orgName))}>開啟 dev.azure.com/{orgName}/_usersSettings/tokens ↗</a>
          : <span className="sub">先填上組織名稱</span>}
        <br />
        需要勾選的權限：<b>Code</b>（讀取與寫入）、<b>Build</b>（讀取）、<b>Identity</b>（讀取，用來搜尋審查者）<br />
        <span className="sub">權杖存在系統的鑰匙圈，不會寫進設定檔。到期前 14 天會提醒你換新的。</span>
      </div>
      <div className="acts">
        {err ? <span className="msg bad">{err}</span> : <span className="msg sub">按「連接」會先試著讀一次你的帳號資料，確認權杖可用</span>}
        <button className="btn" onClick={onCancel} disabled={busy}>取消</button>
        <button className="btn pri" onClick={submit} disabled={!ready || busy}>{busy ? "連接中…" : "連接"}</button>
      </div>
    </div>
  );
}
