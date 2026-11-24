import type { SVGProps } from "react";

const base = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" } as const;
type P = SVGProps<SVGSVGElement>;

export const IcGlobe = (p: P) => <svg {...base} {...p}><circle cx="12" cy="12" r="9" /><path d="M3 12h18" /><path d="M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3Z" /></svg>;
export const IcPull = (p: P) => <svg {...base} {...p}><path d="M12 4v12" /><path d="m6 10 6 6 6-6" /><path d="M4 20h16" /></svg>;
export const IcPush = (p: P) => <svg {...base} {...p}><path d="M12 20V8" /><path d="m6 14 6-6 6 6" /><path d="M4 4h16" /></svg>;
export const IcFetch = (p: P) => <svg {...base} {...p}><path d="M21 12a9 9 0 1 1-3-6.7" /><path d="M21 4v5h-5" /></svg>;
export const IcBranch = (p: P) => <svg {...base} {...p}><circle cx="6" cy="5" r="2" /><circle cx="6" cy="19" r="2" /><circle cx="18" cy="8" r="2" /><path d="M6 7v10" /><path d="M18 10c0 5-12 3-12 7" /></svg>;
export const IcOrganize = (p: P) => <svg {...base} {...p}><path d="M4 6h9M4 12h9M4 18h5" /><path d="m16 9 3 3-3 3" /><path d="M19 12h-6" /></svg>;
export const IcStash = (p: P) => <svg {...base} {...p}><rect x="3" y="4" width="18" height="5" rx="1" /><path d="M5 9v10h14V9" /><path d="M10 13h4" /></svg>;
export const IcPop = (p: P) => <svg {...base} {...p}><rect x="3" y="4" width="18" height="5" rx="1" /><path d="M5 9v10h14V9" /><path d="m10 15 2-2 2 2" /></svg>;
export const IcApply = (p: P) => <svg {...base} {...p}><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M4 15V6a2 2 0 0 1 2-2h9" /></svg>;
export const IcTrash = (p: P) => <svg {...base} {...p}><path d="M4 7h16M10 7V4h4v3M6 7l1 13h10l1-13" /></svg>;
export const IcPalette = (p: P) => <svg {...base} {...p}><path d="M12 3a9 9 0 1 0 0 18c1.1 0 2-.9 2-2 0-.5-.2-1-.5-1.3-.3-.4-.5-.8-.5-1.3 0-1.1.9-2 2-2h2.3A4.7 4.7 0 0 0 22 9.7C22 5.9 17.5 3 12 3z" /><circle cx="7.5" cy="10.5" r="1" /><circle cx="11" cy="7" r="1" /><circle cx="15.5" cy="7.5" r="1" /></svg>;
export const IcSearch = (p: P) => <svg {...base} {...p}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>;
export const IcClose = (p: P) => <svg {...base} {...p}><path d="M6 6l12 12M18 6 6 18" /></svg>;
export const IcPlus = (p: P) => <svg {...base} {...p}><path d="M12 5v14M5 12h14" /></svg>;
export const IcMinus = (p: P) => <svg {...base} {...p}><path d="M5 12h14" /></svg>;
/** 取消解決：逆時針箭頭圍著驚嘆號，表示回到衝突 */
export const IcUnresolve = (p: P) => <svg {...base} {...p}><path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v5h5" /><path d="M12 8v5" /><path d="M12 16.5v.01" /></svg>;
export const IcUndo =(p: P) => <svg {...base} {...p}><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></svg>;
export const IcRedo = (p: P) => <svg {...base} {...p}><path d="m15 14 5-5-5-5" /><path d="M20 9H9a5 5 0 0 0 0 10h3" /></svg>;
export const IcHistory = (p: P) => <svg {...base} {...p}><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /><path d="M12 7v5l3 2" /></svg>;
export const IcFolder = (p: P) => <svg viewBox="0 0 24 24" fill="currentColor" {...p}><path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" opacity=".55" /></svg>;
export const IcFile = (p: P) => <svg {...base} strokeWidth={1.8} {...p}><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z" /><path d="M14 3v5h5" /></svg>;

// 參照標籤用的小圖示
export const IcHead = (p: P) => <svg {...base} strokeWidth={3} {...p}><path d="m5 12 5 5 9-10" /></svg>;
export const IcLocal = (p: P) => <svg {...base} strokeWidth={2.4} {...p}><rect x="3" y="5" width="18" height="12" rx="2" /><path d="M8 21h8" /></svg>;
export const IcRemote = (p: P) => <svg {...base} strokeWidth={2.4} {...p}><path d="M7 18a5 5 0 1 1 1-9.9A6 6 0 0 1 19.5 10 4 4 0 0 1 18 18z" /></svg>;
/** 雲朵斜線：只在本機、還沒推送 */
export const IcCloudOff = (p: P) => <svg {...base} strokeWidth={2} {...p}><path d="M7 18a5 5 0 1 1 1-9.9A6 6 0 0 1 19.5 10 4 4 0 0 1 18 18z" /><path d="M3 3l18 18" /></svg>;
export const IcTag = (p: P) => <svg {...base} strokeWidth={2.4} {...p}><path d="M3 12V4h8l10 10-8 8z" /><circle cx="7.5" cy="8.5" r="1.2" /></svg>;
export const IcBack = (p: P) => <svg {...base} {...p}><path d="m15 18-6-6 6-6" /></svg>;
export const IcLayout = (p: P) => <svg {...base} {...p}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /><path d="M9 10h12" /></svg>;
export const IcShield = (p: P) => <svg {...base} {...p}><path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z" /><path d="m9 12 2 2 4-4" /></svg>;
export const IcUser = (p: P) => <svg {...base} {...p}><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 4-6 8-6s8 2 8 6" /></svg>;
export const IcInfo = (p: P) => <svg {...base} {...p}><circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 8h.01" /></svg>;
export const IcEye = (p: P) => <svg {...base} {...p}><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>;
export const IcEyeOff = (p: P) => <svg {...base} {...p}><path d="M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-2.6 3.4M6.2 6.2C3.6 8 2 12 2 12s3.5 7 10 7a9.6 9.6 0 0 0 5.8-1.8" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /><path d="M3 3l18 18" /></svg>;
