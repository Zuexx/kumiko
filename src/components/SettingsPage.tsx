import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { homeDir } from "@tauri-apps/api/path";
import type { GhState } from "../ipc/api";
import { THEMES, THEME_ORDER, type ThemeId } from "../themes";
import { SYNTAX_SCHEMES, type SyntaxScheme } from "../syntaxScheme";
import { highlightLines } from "../syntax";
import { Code } from "./Code";
import { LAYOUT_SETTINGS, SECTIONS, SETTING_DEFAULTS, currentSection, type LayoutKey, type Rect, type SectionId, type SettingKey, type Settings } from "../settings";
import { defaultCloneRoot } from "../remoteRepos";
import { AccountsSection } from "./AccountsSection";
import { IcBack, IcFetch, IcInfo, IcLayout, IcPalette, IcShield, IcUser } from "./icons";
import { FETCH_INTERVALS, type FetchInterval } from "../autoFetch";
import { AppIcon, CopyVersion, useAboutInfo } from "./AboutDialog";
import { osLabel } from "../about";
import { loadLang, tr } from "../i18n";
import { LANG_ORDER, langLabel, switchLang, sysLang } from "../lang";

interface Props {
  values: Settings;
  onChange: <K extends SettingKey>(key: K, value: Settings[K]) => void;
  onClose: () => void;
  /** 打開時要捲到的分類 */
  section?: SectionId;
  gh: GhState | null;
  reloadGh: () => void;
  /** 開啟關於視窗 */
  onAbout: () => void;
}

const SEC_ICON: Record<SectionId, ReactNode> = { look: <IcPalette />, layout: <IcLayout />, confirm: <IcShield />, sync: <IcFetch />, acct: <IcUser />, about: <IcInfo /> };

/** 設定整頁：佔滿分頁區域，左邊分類（點了捲到該段），右邊所有設定；改了立即生效 */
export function SettingsPage({ values, onChange, onClose, section, gh, reloadGh, onAbout }: Props) {
  const [cur, setCur] = useState<SectionId>("look");
  const body = useRef<HTMLDivElement>(null);
  const secs = useRef<Partial<Record<SectionId, HTMLElement | null>>>({});

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector(".overlay")) { e.preventDefault(); onClose(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const onScroll = () => {
    const el = body.current;
    if (!el) return;
    const tops = SECTIONS.map((s) => ({ id: s.id, top: (secs.current[s.id]?.offsetTop ?? 0) - el.offsetTop }));
    setCur(currentSection(tops, el.scrollTop, el.scrollTop + el.clientHeight >= el.scrollHeight - 2));
  };
  const jump = (id: SectionId) => {
    const el = body.current, sec = secs.current[id];
    if (el && sec) el.scrollTo({ top: sec.offsetTop - el.offsetTop - 10, behavior: "smooth" });
  };
  // 指定分類打開時直接捲過去（不要動畫）
  useEffect(() => {
    const el = body.current, sec = section && secs.current[section];
    if (el && sec) { el.scrollTop = sec.offsetTop - el.offsetTop - 10; setCur(section!); }
  }, [section]);
  const reset = () => (Object.keys(SETTING_DEFAULTS) as SettingKey[]).forEach((k) => onChange(k, SETTING_DEFAULTS[k]));

  return (
    <div className="settings">
      <div className="settings-left">
        <button className="settings-back" onClick={onClose}><IcBack />{tr("回到儲存庫")}</button>
        <div className="settings-title">{tr("設定")}</div>
        <nav className="settings-nav">
          {SECTIONS.map((s) => (
            <a key={s.id} className={cur === s.id ? "on" : ""} onClick={() => jump(s.id)}>
              {SEC_ICON[s.id]}{s.label}
            </a>
          ))}
        </nav>
      </div>
      <div className="settings-body" ref={body} onScroll={onScroll}>
        <div className="settings-inner">
          {SECTIONS.map((s) => (
            <section key={s.id} className="settings-sec" ref={(el) => { secs.current[s.id] = el; }}>
              <h2>{s.label}</h2>
              <p className="lead">{s.lead}</p>
              {s.id === "about" ? (
                <AboutSetting onAbout={onAbout} />
              ) : s.id === "acct" ? (
                <>
                  <AccountsSection gh={gh} reloadGh={reloadGh} />
                  <CloneSetting root={values.cloneRoot} byOwner={values.cloneByOwner}
                    onRoot={(v) => onChange("cloneRoot", v)} onByOwner={(v) => onChange("cloneByOwner", v)} />
                </>
              ) : (
                <>
                  {s.keys.map((k) => k === "cloneRoot" || k === "cloneByOwner" ? null : k === "fetchInterval"
                    ? <FetchSetting key={k} value={values.fetchInterval} onChange={(v) => onChange("fetchInterval", v)} />
                    : k === "syntax"
                    ? <SyntaxSetting key={k} value={values.syntax} onChange={(v) => onChange("syntax", v)} />
                    : k === "theme"
                    ? <Fragment key={k}><LangSetting /><ThemeSetting value={values.theme} onChange={(v) => onChange("theme", v)} /></Fragment>
                    : <LayoutSetting key={k} k={k} value={values[k]} onChange={(v) => onChange(k, v as never)} />)}
                </>
              )}
            </section>
          ))}
          <div className="settings-foot">
            <span>{tr("設定立即生效，所有分頁共用。")}</span>
            <button className="btn" onClick={reset}>{tr("全部恢復預設")}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** 關於：版號、作業系統、複製版本資訊 */
function AboutSetting({ onAbout }: { onAbout: () => void }) {
  const info = useAboutInfo();
  return (
    <div className="settings-set about-set">
      <AppIcon size={48} />
      <div className="about-text">
        <h3>Kumiko {info.version}</h3>
        <div className="hint">{osLabel(info.os, info.arch)}</div>
      </div>
      <CopyVersion info={info} />
      <button className="btn" onClick={onAbout}>{tr("開啟關於視窗")}</button>
    </div>
  );
}

/** 下載位置：路徑框顯示實際路徑，空字串時顯示預設 */
function LangSetting() {
  const [cur, setCur] = useState(loadLang);
  return (
    <div className="settings-set">
      <h3>{tr("介面語言")}</h3>
      <div className="hint">{tr("換了之後畫面會重新載入，開著的分頁不變。提交訊息、分支名稱這些你自己寫的內容不會翻譯。")}</div>
      <div className="seg lang-seg">
        {LANG_ORDER.map((l) => <button key={l} className={cur === l ? "on" : ""} onClick={() => { setCur(l); switchLang(l); }}>{langLabel(l, sysLang())}</button>)}
      </div>
    </div>
  );
}

function FetchSetting({ value, onChange }: { value: FetchInterval; onChange: (v: FetchInterval) => void }) {
  return (
    <div className="settings-set">
      <h3>{tr("自動擷取")}</h3>
      <div className="hint">{tr("每隔一段時間在背景擷取所有遠端，看得到別人推上去的新提交；不會改動你的分支或檔案。需要輸入密碼的遠端會跳過，不會彈出登入視窗。只擷取目前看著的分頁，程式在背景時暫停。")}</div>
      <div className="seg fetch-seg">
        {FETCH_INTERVALS.map((o) => <button key={o.id} className={value === o.id ? "on" : ""} onClick={() => onChange(o.id)}>{o.label}</button>)}
      </div>
    </div>
  );
}

function CloneSetting({ root, byOwner, onRoot, onByOwner }: { root: string; byOwner: boolean; onRoot: (v: string) => void; onByOwner: (v: boolean) => void }) {
  const [home, setHome] = useState("");
  useEffect(() => { homeDir().then(setHome).catch(() => {}); }, []);
  const def = defaultCloneRoot(home, home.includes("\\"));
  const shown = root || (home ? def : "~/Documents/GitHub");
  const change = async () => {
    const dir = await open({ directory: true, title: tr("選擇下載位置"), defaultPath: shown });
    if (typeof dir === "string") onRoot(dir);
  };
  return (
    <div className="settings-set clone-set">
      <h3>{tr("下載位置")}</h3>
      <div className="hint">{tr("從遠端儲存庫下載時，預設放在這個資料夾。")}</div>
      <div className="clone-row">
        <input className="clone-path" readOnly value={shown} title={shown} />
        <button className="btn" onClick={() => void change()}>{tr("變更…")}</button>
        {root && <button className="btn ghost" onClick={() => onRoot("")}>{tr("用預設")}</button>}
      </div>
      <label className="clone-chk">
        <input type="checkbox" checked={byOwner} onChange={(e) => onByOwner(e.target.checked)} />
        {tr("依擁有者分資料夾（例如 ~/Documents/GitHub/zuexxstudio/api）")}
      </label>
    </div>
  );
}

function Option({ on, label, isDefault, onClick, children }: { on: boolean; label: string; isDefault: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button className={`settings-opt${on ? " on" : ""}`} onClick={onClick} aria-pressed={on}>
      {children}
      <span className="lb"><span className="rd" />{label}{isDefault && <span className="def">{tr("預設")}</span>}</span>
    </button>
  );
}

function ThemeSetting({ value, onChange }: { value: ThemeId; onChange: (v: ThemeId) => void }) {
  return (
    <div className="settings-set">
      <h3>{tr("主題")}</h3>
      <div className="hint">{tr("整個介面的配色。")}</div>
      <div className="settings-opts four">
        {THEME_ORDER.map((id) => (
          <Option key={id} on={value === id} label={THEMES[id].label} isDefault={id === SETTING_DEFAULTS.theme} onClick={() => onChange(id)}>
            <ThemeThumb id={id} />
          </Option>
        ))}
      </div>
    </div>
  );
}

const SYNTAX_SAMPLE = [
  "// next fetch time",
  "export function next(n: number) {",
  "  const ms = n * 60_000;",
  '  return { at: ms, unit: "ms" };',
  "}",
];

function SyntaxSetting({ value, onChange }: { value: SyntaxScheme; onChange: (v: SyntaxScheme) => void }) {
  const toks = useMemo(() => highlightLines(SYNTAX_SAMPLE, "typescript"), []);
  const cur = SYNTAX_SCHEMES.find((s) => s.id === value);
  return (
    <div className="settings-set">
      <h3>{tr("語法上色")}</h3>
      <div className="hint">{tr("差異、PR、逐行追溯、檔案歷史、衝突編輯器裡的程式碼依檔案類型上色。")}{cur && " " + cur.hint}</div>
      <div className="settings-opts four">
        {SYNTAX_SCHEMES.map((s) => (
          <Option key={s.id} on={value === s.id} label={s.label} isDefault={s.id === SETTING_DEFAULTS.syntax} onClick={() => onChange(s.id)}>
            <span className="syn-thumb" data-syntax={s.id}>
              {SYNTAX_SAMPLE.map((l, i) => <span key={i} className="sl"><Code text={l} toks={toks?.[i]} /></span>)}
            </span>
          </Option>
        ))}
      </div>
    </div>
  );
}

/** 用該主題自己的配色（data-theme 換掉 CSS 變數）畫一小段提交圖 */
function ThemeThumb({ id }: { id: ThemeId }) {
  const pal = THEMES[id].palette.slice(0, 4);
  return (
    <span className="theme-thumb" data-theme={id}>
      <svg viewBox="0 0 160 100" preserveAspectRatio="none">
        {pal.map((c, i) => <path key={c} d={`M${14 + i * 10} 0V100`} stroke={c} strokeWidth={2.2} fill="none" />)}
        {[0, 1, 2, 3, 0, 1].map((l, i) => (
          <g key={i}>
            <circle cx={14 + l * 10} cy={12 + i * 15} r={3.2} fill="var(--bg)" stroke={pal[l]} strokeWidth={2} />
            <rect x={58} y={10 + i * 15} width={60 + (i * 17) % 50} height={4} rx={2} fill="var(--muted)" opacity={0.35} />
          </g>
        ))}
      </svg>
    </span>
  );
}

function LayoutSetting({ k, value, onChange }: { k: LayoutKey; value: string; onChange: (v: string) => void }) {
  const s = LAYOUT_SETTINGS[k];
  return (
    <div className="settings-set">
      <h3>{s.title}</h3>
      <div className="hint">{s.hint}</div>
      <div className="settings-opts">
        {s.opts.map((o) => (
          <Option key={o.id} on={value === o.id} label={o.label} isDefault={o.id === SETTING_DEFAULTS[k]} onClick={() => onChange(o.id)}>
            <LayoutThumb rects={o.rects} />
          </Option>
        ))}
      </div>
    </div>
  );
}

function LayoutThumb({ rects }: { rects: Rect[] }) {
  return (
    <span className="layout-thumb">
      {rects.map(([kind, x, y, w, h], i) => (
        <i key={i} className={kind} style={{ left: `${x}%`, top: `${y}%`, width: `${w}%`, height: `${h}%` }} />
      ))}
    </span>
  );
}
