import { tr } from "./i18n";
// 「關於」的純邏輯：作業系統名稱、要複製的版本資訊。

export const ABOUT_URL = "https://github.com/Zuexx/kumiko";

const OS: Record<string, string> = { macos: "macOS", windows: "Windows" };
const ARCH: Record<string, string> = { aarch64: "arm64", x86_64: "x64" };

/** Rust 的 std::env::consts（OS、ARCH）→ 例如「macOS arm64」；不認得的原樣顯示 */
export function osLabel(os: string, arch: string): string {
  return [OS[os] ?? os, ARCH[arch] ?? arch].filter(Boolean).join(" ");
}

/** 回報問題時貼的文字，例如「Kumiko 0.1.0-beta.2（macOS arm64）」 */
export function copyText(version: string, os: string, arch: string): string {
  const label = osLabel(os, arch);
  return label ? tr("Kumiko {version}（{label}）", { version, label }) : `Kumiko ${version}`;
}
