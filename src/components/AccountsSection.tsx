import { useRef, useState } from "react";
import { useFlash } from "../hooks/useFlash";
import { useLoad } from "../hooks/useLoad";
import { useUnmount } from "../hooks/useUnmount";
import { openExternal } from "../ipc/native";
import { commands } from "../ipc/bindings";
import type { Account, GhAccount, GhState, LoginCode } from "../ipc/types";
import { Dialog, type DialogSpec } from "./ui";
import { adoErrText, expiryState, tokenPageUrl } from "../accounts";
import { tr, trn } from "../i18n";

type FormTarget = { org: string | null } | null;

const ACCOUNTS = { list: "accounts" };

export function AccountsSection({ gh, reloadGh }: { gh: GhState | null; reloadGh: () => void }) {
  const list = useLoad(ACCOUNTS, commands.accountsList);
  const accounts: Account[] = list.data ?? [];
  const [removeErr, setRemoveErr] = useState<string | null>(null);
  const listErr = list.err !== null ? adoErrText(list.err) : removeErr ?? "";
  const [form, setForm] = useState<FormTarget>(null);
  const [dialog, setDialog] = useState<DialogSpec | null>(null);

  const reload = () => { setRemoveErr(null); list.reload(); };

  const remove = (org: string) => setDialog({
    kind: "confirm", danger: true, ok: tr("移除"),
    title: tr("移除組織 {org}？", { org }), text: tr("儲存在系統鑰匙圈的權杖也會一併刪除；之後要再用得重新連接。"),
    onOk: async () => {
      try { await commands.accountRemove(org); } catch (e) { setRemoveErr(adoErrText(String(e))); return; }
      reload();
    },
  });

  return (
    <div className="accts">
      <GithubCard gh={gh} reloadGh={reloadGh} setDialog={setDialog} />

      <div className="svc">
        <div className="svc-hd">
          <span className="logo lg-az">Az</span>
          <div className="nm"><b>Azure DevOps</b><span className="sub">{tr("用個人存取權杖（PAT）連接")}</span></div>
          <div className="r">
            {accounts.length === 0 && !form && <><span className="tag off">{tr("未連接")}</span><button className="btn pri" onClick={() => setForm({ org: null })}>{tr("連接")}</button></>}
            {accounts.length > 0 && !form && <button className="btn" onClick={() => setForm({ org: null })}>{tr("＋ 再連一個組織")}</button>}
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
            onDone={() => { setForm(null); reload(); }}
          />
        )}
      </div>

      <div className="svc dim"><div className="svc-hd"><span className="logo lg-bb">Bb</span><div className="nm"><b>Bitbucket</b><span className="sub">{tr("之後支援")}</span></div><div className="r"><span className="tag later">{tr("之後做")}</span></div></div></div>
      <div className="svc dim"><div className="svc-hd"><span className="logo lg-gl">GL</span><div className="nm"><b>GitLab</b><span className="sub">{tr("之後支援")}</span></div><div className="r"><span className="tag later">{tr("之後做")}</span></div></div></div>
      {dialog && <Dialog spec={dialog} onClose={() => setDialog(null)} />}
    </div>
  );
}

type Login = { code: LoginCode; expired: boolean } | null;

function GithubCard({ gh, reloadGh, setDialog }: { gh: GhState | null; reloadGh: () => void; setDialog: (d: DialogSpec) => void }) {
  const [login, setLogin] = useState<Login>(null);
  const [starting, setStarting] = useState(false);
  const [adding, setAdding] = useState(false);
  const [err, setErr] = useState("");
  const [copied, flashCopied] = useFlash(1500);
  const flow = useRef<string | null>(null);
  useUnmount(() => { if (flow.current) void commands.ghLoginCancel(flow.current).catch(() => {}); });

  const accounts = gh?.accounts ?? [];
  const ghLogins = gh?.ghLogins ?? [];

  const start = async () => {
    setErr(""); setAdding(false); setStarting(true);
    let code: LoginCode;
    try { code = await commands.ghLoginStart(); } catch (e) { setErr(adoErrText(String(e))); setStarting(false); return; }
    setStarting(false);
    flow.current = code.flow;
    setLogin({ code, expired: false });
    void openExternal(code.verificationUri).catch(() => {});
    try {
      await commands.ghLoginWait(code.flow);
      if (flow.current !== code.flow) return;
      flow.current = null; setLogin(null); reloadGh();
    } catch (e) {
      if (flow.current !== code.flow) return;
      const c = String(e);
      if (c === "GH_DEVICE_EXPIRED") { flow.current = null; setLogin({ code, expired: true }); return; }
      flow.current = null; setLogin(null);
      if (c !== "CANCELLED") setErr(adoErrText(c));
    }
  };
  const cancel = () => {
    const f = flow.current;
    flow.current = null; setLogin(null);
    if (f) void commands.ghLoginCancel(f).catch(() => {});
  };
  const run = async (f: () => Promise<unknown>) => {
    setErr("");
    try { await f(); } catch (e) { setErr(adoErrText(String(e))); }
    reloadGh();
  };
  const adopt = (l: string) => { setAdding(false); void run(() => commands.ghAdopt(l)); };
  const remove = (a: GhAccount) => setDialog({
    kind: "confirm", danger: true, ok: tr("登出"),
    title: tr("登出 {login}？", { login: a.login }),
    text: a.source === "gh" ? tr("只會從 Kumiko 移除；gh 本身的登入不受影響。") : tr("儲存在系統鑰匙圈的權杖也會一併刪除；之後要再用得重新登入。"),
    onOk: () => run(() => commands.ghAccountRemove(a.login)),
  });
  const copy = () => {
    if (!login) return;
    navigator.clipboard?.writeText(login.code.userCode).then(flashCopied).catch(() => {});
  };

  const busy = login !== null || starting;
  const none = accounts.length === 0;
  return (
    <div className="svc">
      <div className="svc-hd">
        <span className="logo lg-gh">GH</span>
        <div className="nm"><b>GitHub</b><span className="sub">{tr("用瀏覽器登入，或沿用 gh 的帳號")}</span></div>
        <div className="r">
          {none && !busy && <>
            <span className="tag off">{tr("未連接")}</span>
            {ghLogins.map((l) => <button key={l} className="btn" onClick={() => adopt(l)}>{tr("沿用 gh 的帳號（{l}）", { l })}</button>)}
            <button className="btn pri" onClick={() => void start()}>{tr("用 GitHub 登入")}</button>
          </>}
          {!none && !busy && !adding && <button className="btn" onClick={() => setAdding(true)}>{tr("＋ 再加一個帳號")}</button>}
        </div>
      </div>
      {err && <div className="acct err">{err}</div>}
      {adding && !busy && (
        <div className="acct add">
          <span className="sub">{tr("新增帳號的方式")}</span>
          <div className="r">
            <button className="btn pri" onClick={() => void start()}>{tr("Kumiko 登入")}</button>
            {ghLogins.map((l) => <button key={l} className="btn" onClick={() => adopt(l)}>{tr("沿用 gh（{l}）", { l })}</button>)}
            <button className="btn ghost" onClick={() => setAdding(false)}>{tr("取消")}</button>
          </div>
        </div>
      )}
      {accounts.map((a) => (
        <div className="acct" key={a.login}>
          {a.avatar ? <img className="av" src={a.avatar} alt="" /> : <span className="av" />}
          <span className="mono">{a.login}</span>
          <span className="sub">{a.source === "gh" ? tr("沿用 gh") : tr("Kumiko 登入")}</span>
          <div className="r">
            {a.ghGone ? <span className="tag bad">{tr("gh 已登出這個帳號")}</span>
              : a.invalid ? <span className="tag bad">{tr("已失效")}</span>
              : gh?.active === a.login && <span className="tag ok">{tr("使用中")}</span>}
            {a.invalid && !a.ghGone && <button className="btn" disabled={busy} onClick={() => a.source === "gh" ? adopt(a.login) : void start()}>{tr("重新登入")}</button>}
            {gh?.active !== a.login && !a.invalid && !a.ghGone && <button className="btn ghost" onClick={() => void run(() => commands.ghAccountUse(a.login))}>{tr("切換成這個")}</button>}
            <button className="btn ghost danger" onClick={() => remove(a)}>{tr("登出")}</button>
          </div>
        </div>
      ))}
      {starting && <div className="form"><span className="sub">{tr("正在取得代碼…")}</span></div>}
      {login && (
        <div className="form">
          {login.expired ? (
            <>
              <div className="msg bad">{tr("代碼過期了")}</div>
              <div className="acts"><button className="btn" onClick={cancel}>{tr("取消")}</button><button className="btn pri" onClick={() => void start()}>{tr("重新取得代碼")}</button></div>
            </>
          ) : (
            <>
              <div className="code-row">
                <span className="code">{login.code.userCode}</span>
                <button className="btn" onClick={copy}>{copied ? tr("已複製") : tr("複製")}</button>
              </div>
              <div className="sub">{tr("已幫你打開 github.com/login/device，貼上這組代碼並按 Authorize")}</div>
              <div className="waiting"><span className="spin" />{tr("等你在瀏覽器完成…")}</div>
              <div className="acts">
                <button className="btn" onClick={() => void openExternal(login.code.verificationUri).catch(() => {})}>{tr("重新打開瀏覽器")}</button>
                <button className="btn" onClick={cancel}>{tr("取消")}</button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function AccountRow({ a, onSwap, onRemove }: { a: Account; onSwap: () => void; onRemove: () => void }) {
  const st = a.missing ? "expired" : expiryState(a.expires, new Date());
  const tag = st === "expired" ? <span className="tag bad">{tr("已失效")}</span>
    : st === "soon" ? <span className="tag warn">{tr("即將到期")}</span>
    : <span className="tag ok">{tr("已連接")}</span>;
  return (
    <div className="acct">
      <span className="mono">{a.org}</span>
      <span className="sub">{a.name} · {a.email}</span>
      <div className="r">
        {tag}
        {a.missing
          ? <span className="sub">{tr("鑰匙圈裡沒有權杖，請換權杖")}</span>
          : a.expires && <span className="sub">{a.expires.replace(/-/g, "/")} {st === "expired" ? tr("已到期") : tr("到期")}</span>}
        <button className="btn ghost" onClick={onSwap}>{tr("換權杖")}</button>
        <button className="btn ghost danger" onClick={onRemove}>{tr("移除")}</button>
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
      await commands.accountConnect(orgName, token.trim(), expires || null);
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
        <label>{tr("組織")}</label>
        <div className="pre"><span>dev.azure.com/</span>
          <input value={org} disabled={lockedOrg !== null || busy} placeholder={tr("例如 contoso")} onChange={(e) => setOrg(e.target.value)} />
        </div>
      </div>
      <div className="fld">
        <label>{tr("個人存取權杖（PAT）")}</label>
        <input type="password" autoComplete="off" value={token} disabled={busy} onChange={(e) => setToken(e.target.value)} />
      </div>
      <div className="fld">
        <label>{tr("到期日（選填）")}</label>
        <input type="date" value={expires} disabled={busy} onChange={(e) => setExpires(e.target.value)} />
      </div>
      <div className="scopes">
        {tr("到 Azure DevOps 產生一組權杖：")}
        {orgName
          ? <a className="ln" onClick={() => void openExternal(tokenPageUrl(orgName))}>{tr("開啟 dev.azure.com/{orgName}/_usersSettings/tokens ↗", { orgName })}</a>
          : <span className="sub">{tr("先填上組織名稱")}</span>}
        <br />
        {trn("需要勾選的權限：{code}（讀取與寫入）、{build}（讀取）、{identity}（讀取，用來搜尋審查者）", { code: <b>Code</b>, build: <b>Build</b>, identity: <b>Identity</b> })}<br />
        <span className="sub">{tr("權杖存在系統的鑰匙圈，不會寫進設定檔。到期前 14 天會提醒你換新的。")}</span>
      </div>
      <div className="acts">
        {err ? <span className="msg bad">{err}</span> : <span className="msg sub">{tr("按「連接」會先試著讀一次你的帳號資料，確認權杖可用")}</span>}
        <button className="btn" onClick={onCancel} disabled={busy}>{tr("取消")}</button>
        <button className="btn pri" onClick={submit} disabled={!ready || busy}>{busy ? tr("連接中…") : tr("連接")}</button>
      </div>
    </div>
  );
}
