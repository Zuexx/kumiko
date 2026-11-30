import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import { api } from "../ipc/api";
import { ABOUT_URL, copyText, osLabel } from "../about";
import { tr } from "../i18n";
import { AboutUpdate } from "./Update";

export interface AboutInfo { version: string; os: string; arch: string }

/** 版號（來自 package.json，經 tauri.conf.json）與作業系統 */
export function useAboutInfo(): AboutInfo {
  const [info, setInfo] = useState<AboutInfo>({ version: "", os: "", arch: "" });
  useEffect(() => {
    Promise.all([getVersion().catch(() => ""), api.platformInfo().catch(() => ({ os: "", arch: "" }))])
      .then(([version, p]) => setInfo({ version, ...p }));
  }, []);
  return info;
}

/** 和程式圖示（design/app-icon.svg）同一個形狀 */
export function AppIcon({ size = 64 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden>
      <defs>
        <linearGradient id="about-bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#141417" /><stop offset="1" stopColor="#1f1f25" />
        </linearGradient>
      </defs>
      <rect x="6" y="6" width="88" height="88" rx="21" fill="url(#about-bg)" />
      <g transform="translate(24 18) scale(1.33)" fill="none" strokeWidth={3.6} strokeLinecap="round">
        <path d="M16 6V42" stroke="#a78bfa" />
        <path d="M16 13C16 21 32 17 32 25V27C32 35 16 31 16 37" stroke="#e4e4e7" strokeOpacity=".55" />
        <circle cx="16" cy="13" r="4.5" fill="#141417" stroke="#a78bfa" />
        <circle cx="32" cy="26" r="4.5" fill="#141417" stroke="#e4e4e7" strokeOpacity=".75" />
        <circle cx="16" cy="37" r="4.5" fill="#a78bfa" stroke="#a78bfa" />
      </g>
    </svg>
  );
}

/** 「複製版本資訊」按鈕，成功時短暫顯示「已複製」 */
export function CopyVersion({ info }: { info: AboutInfo }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard?.writeText(copyText(info.version, info.os, info.arch))
      .then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })
      .catch(() => {});
  };
  return <button className="btn" disabled={!info.version} onClick={copy}>{copied ? tr("已複製") : tr("複製版本資訊")}</button>;
}

export function AboutDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const info = useAboutInfo();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mconfirm a about" role="dialog" aria-label={tr("關於 Kumiko")}>
        <AppIcon />
        <div className="about-name">Kumiko</div>
        <div className="about-ver">{info.version || "…"}{info.os && <span>{"\u3000"}{osLabel(info.os, info.arch)}</span>}</div>
        <div className="about-lead">{tr("看得懂的 Git 圖形介面")}</div>
        <div className="about-acts">
          <CopyVersion info={info} />
          <button className="btn" onClick={() => void openUrl(ABOUT_URL).catch(() => {})}>{tr("GitHub 頁面 ↗")}</button>
        </div>
        <AboutUpdate />
      </div>
    </div>
  );
}
