import type { Account } from "./ipc/types";

export const GITLAB_COM = "https://gitlab.com";

export function normalizeGitlabHost(input: string): string | null {
  const m = /^(https?):\/\/([^/?#]*)/i.exec(input.trim());
  if (!m) return null;
  const scheme = m[1].toLowerCase();
  const auth = (m[2].split("@").pop() ?? "").toLowerCase().replace(scheme === "https" ? /:443$/ : /$^/, "");
  const [name, port, extra] = auth.split(":");
  if (extra !== undefined || !name || !/^[a-z0-9.-]+$/.test(name)) return null;
  if (port !== undefined && !/^\d+$/.test(port)) return null;
  const local = name === "localhost" || name === "127.0.0.1";
  if (scheme !== "https" && !local) return null;
  return `${scheme}://${auth}`;
}

export function hostLabel(host: string): string {
  return host.replace(/^https?:\/\//, "");
}

export function tokenPageUrl(host: string): string {
  return `${host}/-/user_settings/personal_access_tokens?name=Kumiko&scopes=api`;
}

export function parseAliases(text: string): string[] {
  return [...new Set(text.split(/[\s,\uFF0C\u3001]+/).map((s) => s.trim().toLowerCase()).filter(Boolean))];
}

export function gitlabAccounts(accounts: Account[]): Account[] {
  return accounts.filter((a) => a.service === "gitlab");
}

export function adoAccounts(accounts: Account[]): Account[] {
  return accounts.filter((a) => a.service === "ado");
}

export function alreadyConnected(accounts: Account[], input: string): boolean {
  const h = normalizeGitlabHost(input);
  return h !== null && gitlabAccounts(accounts).some((a) => a.org === h);
}
