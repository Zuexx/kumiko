import { tr } from "./i18n";

export const ABOUT_URL = "https://github.com/Zuexx/kumiko";

const OS: Record<string, string> = { macos: "macOS", windows: "Windows" };
const ARCH: Record<string, string> = { aarch64: "arm64", x86_64: "x64" };

export function osLabel(os: string, arch: string): string {
  return [OS[os] ?? os, ARCH[arch] ?? arch].filter(Boolean).join(" ");
}

export function copyText(version: string, os: string, arch: string): string {
  const label = osLabel(os, arch);
  return label ? tr("Kumiko {version}（{label}）", { version, label }) : `Kumiko ${version}`;
}
