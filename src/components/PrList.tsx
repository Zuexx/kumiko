import { useState } from "react";
import type { JSX } from "react";
import type { PrSummary } from "../ipc/api";
import { daysLeft, expiryState } from "../accounts";
import { checkSummary, CK_ICON, forgeHint, prNum, reviewLabel } from "../pr";
import type { PullRequests } from "../hooks/usePullRequests";
import { Avatar } from "./Avatar";
import { tr } from "../i18n";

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
              {c.state !== "none" && <span className={`ck ${c.state}`}>{CK_ICON[c.state]} {c.state === "run" ? tr("執行中") : `${c.passed}/${c.total}`}</span>}
              {p.isDraft ? <span className="draft">{tr("草稿")}</span> : rv && <span className={`rv ${rv.cls}`}>{rv.text}</span>}
              <span className="who"><Avatar p={p.author} /></span>
            </div>
          </div>
        );
      })}
    </>
  );
}

/** 把 text 裡的指令用等寬字顯示 */
function hintText({ text, code = [] }: { text: string; code?: string[] }) {
  return code.reduce<(string | JSX.Element)[]>((parts, c) => parts.flatMap((p, i) => {
    if (typeof p !== "string") return [p];
    const [head, ...rest] = p.split(c);
    return rest.length ? [head, <code key={`${c}${i}`}>{c}</code>, rest.join(c)] : [p];
  }), [text]);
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
  const hint = forgeHint(forge, MAC);
  const ado = forge.kind === "ado" || forge.kind === "adoNoAccount" || forge.kind === "adoAuth";
  const expires = forge.kind === "ado" ? forge.repo.expires : null;
  const left = expires && expiryState(expires, new Date()) === "soon" ? daysLeft(expires, new Date()) : null;
  return (
    <div className="prs">
      <h4 onClick={() => setClosed((c) => !c)}>
        <span>{closed ? "▸" : "▾"} {tr("拉取要求")}{ado && <span className="pr-prov">Azure DevOps</span>}</span>
        <span className="prs-r">
          {left !== null && <span className="prs-soon" title={tr("到設定換一組新的權杖")}>{left === 0 ? tr("權杖今天到期") : tr("權杖 {left} 天後到期", { left })}</span>}
          {error && <span className="prs-warn" title={error}>!</span>}
          {(forge.kind === "ok" || forge.kind === "ado") && <>
            <span>{prs.length}</span>
            <span className="prs-plus" title={tr("開新 PR")} onClick={(e) => { e.stopPropagation(); onNew(); }}>{tr("＋")}</span>
          </>}
        </span>
      </h4>
      {!closed && (
        hint ? <div className="prs-hint">{hintText(hint)}{hint.settings && <button className="btn sm prs-go" onClick={onSettings}>{hint.settings}</button>}</div>
        : prs.length === 0 ? <div className="empty">{tr("沒有開啟中的 PR")}</div>
        : forge.kind === "ok" || forge.kind === "ado" ? <PrRows prs={prs} viewer={forge.repo.viewer} selected={selected} onOpen={onOpen} />
        : null
      )}
    </div>
  );
}
