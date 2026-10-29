import { useState } from "react";
import type { PrSummary } from "../api";
import { adoErrText, daysLeft, expiryState } from "../accounts";
import { checkSummary, CK_ICON, prNum, reviewLabel } from "../pr";
import type { PullRequests } from "../usePullRequests";
import { Avatar } from "./Avatar";

const MAC = navigator.userAgent.includes("Mac");

export function PrRows({ prs, viewer, selected, onOpen }: { prs: PrSummary[]; viewer: string; selected: number | null; onOpen: (n: number) => void }) {
  return (
    <>
      {prs.map((p) => {
        const c = checkSummary(p.checks);
        const rv = reviewLabel(p, viewer);
        return (
          <div key={p.number} className={`pr-it${selected === p.number ? " on" : ""}`} title={`${p.head} → ${p.base}`} onClick={() => onOpen(p.number)}>
            <div className="t"><span className="num">{prNum(p.number, !!p.ado)}</span><span className="nm">{p.title}</span></div>
            <div className="m">
              {c.state !== "none" && <span className={`ck ${c.state}`}>{CK_ICON[c.state]} {c.state === "run" ? "執行中" : `${c.passed}/${c.total}`}</span>}
              {p.isDraft ? <span className="draft">草稿</span> : rv && <span className={`rv ${rv.cls}`}>{rv.text}</span>}
              <span className="who"><Avatar p={p.author} /></span>
            </div>
          </div>
        );
      })}
    </>
  );
}

/** 側欄的「拉取要求」區；origin 不是 GitHub 也不是 Azure DevOps 時整區不顯示 */
export function PrList({ state, selected, onOpen, onNew, onSettings }: {
  state: PullRequests; selected: number | null; onOpen: (n: number) => void; onNew: () => void;
  /** 打開設定頁的「帳號」區 */
  onSettings: () => void;
}) {
  const [closed, setClosed] = useState(false);
  const { forge, prs, error } = state;
  if (!forge || forge.kind === "notGithub") return null;
  const ado = forge.kind === "ado" || forge.kind === "adoNoAccount" || forge.kind === "adoAuth";
  const expires = forge.kind === "ado" ? forge.repo.expires : null;
  const left = expires && expiryState(expires, new Date()) === "soon" ? daysLeft(expires, new Date()) : null;
  return (
    <div className="prs">
      <h4 onClick={() => setClosed((c) => !c)}>
        <span>{closed ? "▸" : "▾"} 拉取要求{ado && <span className="pr-prov">Azure DevOps</span>}</span>
        <span className="prs-r">
          {left !== null && <span className="prs-soon" title="到設定換一組新的權杖">{left === 0 ? "權杖今天到期" : `權杖 ${left} 天後到期`}</span>}
          {error && <span className="prs-warn" title={error}>!</span>}
          {(forge.kind === "ok" || forge.kind === "ado") && <>
            <span>{prs.length}</span>
            <span className="prs-plus" title="開新 PR" onClick={(e) => { e.stopPropagation(); onNew(); }}>＋</span>
          </>}
        </span>
      </h4>
      {!closed && (
        forge.kind === "missing" ? <div className="prs-hint">需要 GitHub CLI：先執行 <code>{MAC ? "brew install gh" : "winget install GitHub.cli"}</code>，再執行 <code>gh auth login</code></div>
        : forge.kind === "auth" ? <div className="prs-hint">gh 還沒登入 {forge.host}：在終端機執行 <code>gh auth login</code></div>
        : forge.kind === "adoNoAccount" || forge.kind === "adoAuth" ? (
          <div className="prs-hint">
            {adoErrText(forge.kind === "adoNoAccount" ? "ADO_NO_ACCOUNT" : "ADO_AUTH")}（{forge.org}）
            <button className="btn sm prs-go" onClick={onSettings}>到設定連接</button>
          </div>
        )
        : prs.length === 0 ? <div className="empty">沒有開啟中的 PR</div>
        : <PrRows prs={prs} viewer={forge.repo.viewer} selected={selected} onOpen={onOpen} />
      )}
    </div>
  );
}
