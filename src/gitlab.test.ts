import { describe, expect, it } from "vitest";
import type { Account } from "./ipc/types";
import { adoAccounts, alreadyConnected, gitlabAccounts, hostLabel, normalizeGitlabHost, parseAliases, tokenPageUrl } from "./gitlab";

const acct = (service: Account["service"], org: string): Account => ({ service, org, id: "", name: "", email: "", expires: null, missing: false, username: "", aliases: [] });

describe("GitLab 主機網址", () => {
  it("只收 https，去掉路徑與結尾斜線，小寫", () => {
    expect(normalizeGitlabHost("https://GitLab.Acme.com/")).toBe("https://gitlab.acme.com");
    expect(normalizeGitlabHost(" https://gitlab.acme.com/group/x?y ")).toBe("https://gitlab.acme.com");
    expect(normalizeGitlabHost("https://gitlab.acme.com:8443")).toBe("https://gitlab.acme.com:8443");
    expect(normalizeGitlabHost("https://gitlab.acme.com:443")).toBe("https://gitlab.acme.com");
    expect(normalizeGitlabHost("https://me@gitlab.acme.com")).toBe("https://gitlab.acme.com");
  });
  it("http 只有 localhost／127.0.0.1 可以", () => {
    expect(normalizeGitlabHost("http://localhost:8929")).toBe("http://localhost:8929");
    expect(normalizeGitlabHost("http://127.0.0.1:8929/")).toBe("http://127.0.0.1:8929");
    expect(normalizeGitlabHost("http://gitlab.acme.com")).toBeNull();
  });
  it("格式不對就是 null", () => {
    for (const bad of ["gitlab.acme.com", "", "https://", "https://a b", "https://h:x", "ftp://h"]) expect(normalizeGitlabHost(bad)).toBeNull();
  });
  it("顯示用的主機名稱與權杖頁", () => {
    expect(hostLabel("https://gitlab.acme.com")).toBe("gitlab.acme.com");
    expect(hostLabel("http://localhost:8929")).toBe("localhost:8929");
    expect(tokenPageUrl("https://gitlab.acme.com")).toBe("https://gitlab.acme.com/-/user_settings/personal_access_tokens?name=Kumiko&scopes=api");
  });
});

describe("其他主機名稱", () => {
  it("逗號、空白、換行都能分隔，去重、小寫", () => {
    expect(parseAliases(" Gitlab-Work, ssh.gitlab.acme.com\ngitlab-work ，x")).toEqual(["gitlab-work", "ssh.gitlab.acme.com", "x"]);
    expect(parseAliases("  ")).toEqual([]);
  });
});

describe("帳號依服務分開", () => {
  const all = [acct("ado", "contoso"), acct("gitlab", "https://gitlab.acme.com")];
  it("ADO 卡片只看 ADO，GitLab 卡片只看 GitLab", () => {
    expect(adoAccounts(all).map((a) => a.org)).toEqual(["contoso"]);
    expect(gitlabAccounts(all).map((a) => a.org)).toEqual(["https://gitlab.acme.com"]);
  });
  it("同一台主機已經連過", () => {
    expect(alreadyConnected(all, "https://GITLAB.acme.com/")).toBe(true);
    expect(alreadyConnected(all, "https://gitlab.com")).toBe(false);
    expect(alreadyConnected(all, "contoso")).toBe(false);
  });
});
