import { useState } from "react";
import type { PrSummary } from "../api";
import { checkSummary, CK_ICON, reviewLabel } from "../pr";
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
            <div className="t"><span className="num">#{p.number}</span><span className="nm">{p.title}</span></div>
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

/** 側欄的「拉取要求」區；origin 不是 GitHub 時整區不顯示 */
export function PrList({ state, selected, onOpen, onNew }: { state: PullRequests; selected: number | null; onOpen: (n: number) => void; onNew: () => void }) {
  const [closed, setClosed] = useState(false);
  const { gh, prs, error } = state;
  // Azure DevOps 的畫面之後再接
  if (!gh || gh.kind === "notGithub" || gh.kind === "ado" || gh.kind === "adoNoAccount" || gh.kind === "adoAuth") return null;
  return (
    <div className="prs">
      <h4 onClick={() => setClosed((c) => !c)}>
        <span>{closed ? "▸" : "▾"} 拉取要求</span>
        <span className="prs-r">
          {error && <span className="prs-warn" title={error}>!</span>}
          {gh.kind === "ok" && <>
            <span>{prs.length}</span>
            <span className="prs-plus" title="開新 PR" onClick={(e) => { e.stopPropagation(); onNew(); }}>＋</span>
          </>}
        </span>
      </h4>
      {!closed && (
        gh.kind === "missing" ? <div className="prs-hint">需要 GitHub CLI：先執行 <code>{MAC ? "brew install gh" : "winget install GitHub.cli"}</code>，再執行 <code>gh auth login</code></div>
        : gh.kind === "auth" ? <div className="prs-hint">gh 還沒登入 {gh.host}：在終端機執行 <code>gh auth login</code></div>
        : prs.length === 0 ? <div className="empty">沒有開啟中的 PR</div>
        : <PrRows prs={prs} viewer={gh.repo.viewer} selected={selected} onOpen={onOpen} />
      )}
    </div>
  );
}
