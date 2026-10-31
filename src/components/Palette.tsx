import type { PalGroup, PalHit } from "../palette";
import { keyParts, SHORTCUTS } from "../shortcuts";
import { tr } from "../i18n";

const GROUP: Record<PalGroup, string> = { recent: tr("最近用過"), act: tr("動作"), branch: tr("分支"), commit: tr("提交"), file: tr("檔案") };
const ICON: Record<PalHit["item"]["group"], string> = { act: "▶", branch: "⎇", commit: "#", file: "F" };

export const Keys = ({ spec, mac }: { spec: string; mac: boolean }) => (
  <span className="keys">{keyParts(spec, mac).map((k, i) => <kbd key={i}>{k}</kbd>)}</span>
);

function Label({ text, hits }: { text: string; hits: number[] }) {
  if (!hits.length) return <>{text}</>;
  const on = new Set(hits);
  const out: React.ReactNode[] = [];
  let run = "", lit = false;
  const flush = () => { if (run) out.push(lit ? <mark key={out.length}>{run}</mark> : run); run = ""; };
  Array.from(text).forEach((ch, i) => {
    if (on.has(i) !== lit) { flush(); lit = on.has(i); }
    run += ch;
  });
  flush();
  return <>{out}</>;
}

/** 搜尋框下面展開的結果（C） */
export function PaletteList({ groups, sel, mac, empty, onPick, onHover }: {
  groups: { group: PalGroup; items: PalHit[] }[];
  sel: number;
  mac: boolean;
  /** 還沒打字：顯示前綴說明 */
  empty: boolean;
  onPick: (h: PalHit) => void;
  onHover: (i: number) => void;
}) {
  let n = 0;
  return (
    // 按下時不讓輸入框失去焦點，點擊才收得到
    <div className="palette" onMouseDown={(e) => e.preventDefault()}>
      {empty && (
        <div className="pal-hint"><span><b>&gt;</b> {tr("動作")}</span><span><b>@</b> {tr("分支")}</span><span><b>#</b> {tr("提交")}</span><span><b>/</b> {tr("檔案")}</span>
          <span className="r">{tr("直接打字＝搜尋提交")}</span></div>
      )}
      <div className="pal-list">
        {groups.length === 0 && <div className="pal-none">{tr("找不到符合的項目")}</div>}
        {groups.map((g) => (
          <div key={g.group}>
            <div className="pal-grp">{GROUP[g.group]}</div>
            {g.items.map((h) => {
              const i = n++;
              return (
                <div key={h.item.id} className={`pal-opt${i === sel ? " on" : ""}`} data-sel={i === sel || undefined}
                  onMouseMove={() => i !== sel && onHover(i)} onClick={() => onPick(h)}>
                  <span className={`ic ${h.item.group}`}>{ICON[h.item.group]}</span>
                  <span className="t"><Label text={h.item.label} hits={h.hits} /></span>
                  {h.item.keys ? <Keys spec={h.item.keys} mac={mac} /> : h.item.sub && <span className="s">{h.item.sub}</span>}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <div className="pal-foot"><span><kbd>↑</kbd><kbd>↓</kbd>{tr("選擇")}</span><span><kbd>Enter</kbd>{tr("執行")}</span><span><kbd>Esc</kbd>{tr("關閉")}</span>
        <span className="r"><Keys spec={SHORTCUTS.shortcuts} mac={mac} />{tr("快捷鍵一覽")}</span></div>
    </div>
  );
}

const GLOBAL: [string, string][] = [
  [tr("指令面板"), SHORTCUTS.palette], [tr("快捷鍵一覽"), SHORTCUTS.shortcuts], [tr("開啟設定"), SHORTCUTS.settings], [tr("開啟儲存庫"), "Ctrl+O"],
  [tr("新分頁／關閉分頁"), tr("Ctrl+T／W")], [tr("切換分頁"), "Ctrl+1–9"], [tr("下一個分頁"), "Ctrl+Tab"],
];
const REPO: [string, string][] = [
  [tr("擷取"), SHORTCUTS.fetch], [tr("拉取"), SHORTCUTS.pull], [tr("推送"), SHORTCUTS.push], [tr("建立分支"), SHORTCUTS.branch],
  [tr("暫存目前的變更"), SHORTCUTS.stash], [tr("提交（在訊息框裡）"), "Ctrl+Enter"], [tr("搜尋提交"), SHORTCUTS.search],
  [tr("復原"), "Ctrl+Z"], [tr("重做"), "Ctrl+Shift+Z"],
];

export function ShortcutSheet({ mac, onClose }: { mac: boolean; onClose: () => void }) {
  const col = (title: string, list: [string, string][]) => (
    <div><h4>{title}</h4>{list.map(([name, spec]) => <div className="k" key={name}><span>{name}</span><Keys spec={spec} mac={mac} /></div>)}</div>
  );
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal sheet" tabIndex={-1} ref={(el) => el?.focus()} onKeyDown={(e) => e.key === "Escape" && onClose()}>
        <h3>{tr("快捷鍵")}</h3>
        <p>{mac ? "" : tr("Mac 上 Ctrl 換成 ⌘。")}{tr("指令面板裡的動作也會顯示快捷鍵。")}</p>
        <div className="cols">{col(tr("全域"), GLOBAL)}{col(tr("儲存庫"), REPO)}</div>
        <div className="acts"><button className="btn" onClick={onClose}>{tr("關閉")}</button></div>
      </div>
    </div>
  );
}
