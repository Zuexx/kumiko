import { describe, expect, it } from "vitest";
import type { Account, GhAccount, GhState, RemoteRepo } from "./ipc/types";
import { chipAccount, cloneTarget, cloneTitle, connectedServices, defaultCloneRoot, filterRepos, groupRepos, listErrText, netToast, pickService } from "./remoteRepos";
import { adoErrText } from "./accounts";

const gh = (o: string, n: string, group: RemoteRepo["group"], description: string | null = null): RemoteRepo => ({
  service: "github", key: `github.com/${o}/${n}`.toLowerCase(), owner: o, name: n, project: null, group,
  private: false, description, language: null, pushedAt: null, cloneUrl: `https://github.com/${o}/${n}.git`, localPath: null,
});
const ado = (org: string, project: string, n: string): RemoteRepo => ({
  service: "ado", key: `ado/${org}/${project}/${n}`.toLowerCase(), owner: org, name: n, project, group: "ado",
  private: true, description: null, language: null, pushedAt: null, cloneUrl: `https://dev.azure.com/${org}/${project}/_git/${n}`, localPath: null,
});
const gl = (host: string, ns: string, n: string): RemoteRepo => ({
  service: "gitlab", key: `gitlab/${host}/${ns}/${n}`, owner: host, name: n, project: ns, group: "gitlab",
  private: true, description: null, language: null, pushedAt: null, cloneUrl: `https://${host}/${ns}/${n}.git`, localPath: null,
});
const glAcct = (host: string): Account => ({ service: "gitlab", org: host, id: "", name: "", email: "", expires: null, missing: false, username: "a", aliases: [], invalid: false });
const acct = (login: string): GhAccount => ({ login, avatar: "", source: "kumiko", invalid: false, ghGone: false });
const adoAcct = (org: string): Account => ({ service: "ado", org, id: "", name: "", email: "", expires: null, missing: false, username: "", aliases: [], invalid: false });

describe("遠端儲存庫", () => {
  it("GitHub 分組：我的 → 組織（不分大小寫排序）→ 協作；組內維持原順序", () => {
    const list = [
      gh("acme", "crawler", "collab"), gh("beta", "b1", "org"), gh("zuexx", "kumiko", "mine"),
      gh("Alpha", "a1", "org"), gh("zuexx", "notes", "mine"), gh("beta", "b2", "org"),
    ];
    const g = groupRepos(list);
    expect(g.map((x) => x.title)).toEqual(["我的", "組織 · Alpha", "組織 · beta", "協作 · acme"]);
    expect(g[0].repos.map((r) => r.name)).toEqual(["kumiko", "notes"]);
    expect(g[2].repos.map((r) => r.name)).toEqual(["b1", "b2"]);
    expect(new Set(g.map((x) => x.id)).size).toBe(4);
  });
  it("協作依擁有者分組並排序", () => {
    const g = groupRepos([gh("zed", "x", "collab"), gh("Bob", "y", "collab"), gh("zed", "z", "collab")]);
    expect(g.map((x) => x.title)).toEqual(["協作 · Bob", "協作 · zed"]);
    expect(g[1].repos.map((r) => r.name)).toEqual(["x", "z"]);
  });
  it("Azure DevOps 每個組織一組，標題是組織名", () => {
    const g = groupRepos([ado("zuexxstudio", "kumiko", "kumiko"), ado("contoso", "Shop", "web"), ado("zuexxstudio", "kumiko", "docs")]);
    expect(g.map((x) => x.title)).toEqual(["zuexxstudio", "contoso"]);
    expect(g[0].repos.map((r) => r.name)).toEqual(["kumiko", "docs"]);
  });

  it("篩選比對名稱、擁有者、說明，不分大小寫", () => {
    const list = [gh("zuexx", "api", "mine"), gh("zuexx", "site", "mine", "後端 API 文件"), gh("acme", "web", "collab"), gh("zuexx", "notes", "mine")];
    expect(filterRepos(list, "API").map((r) => r.name)).toEqual(["api", "site"]);
    expect(filterRepos(list, "acme").map((r) => r.name)).toEqual(["web"]);
    expect(filterRepos(list, "")).toEqual(list);
    expect(filterRepos(list, "  ")).toEqual(list);
  });

  it("預設下載位置", () => {
    expect(defaultCloneRoot("/Users/z", false)).toBe("/Users/z/Documents/GitHub");
    expect(defaultCloneRoot("/Users/z/", false)).toBe("/Users/z/Documents/GitHub");
    expect(defaultCloneRoot("C:\\Users\\Z", true)).toBe("C:\\Users\\Z\\Documents\\GitHub");
  });

  it("下載目標", () => {
    const api = gh("zuexxstudio", "api", "org");
    expect(cloneTarget("/Users/z/Documents/GitHub/", api, true, false)).toBe("/Users/z/Documents/GitHub/zuexxstudio/api");
    expect(cloneTarget("/Users/z/Documents/GitHub/", api, false, false)).toBe("/Users/z/Documents/GitHub/api");
    const k = ado("zuexxstudio", "kumiko", "kumiko");
    expect(cloneTarget("C:\\Users\\Z\\Documents\\GitHub", k, true, true)).toBe("C:\\Users\\Z\\Documents\\GitHub\\zuexxstudio\\kumiko\\kumiko");
    expect(cloneTarget("C:\\Users\\Z\\Documents\\GitHub\\", k, false, true)).toBe("C:\\Users\\Z\\Documents\\GitHub\\kumiko");
  });

  it("帳號標籤只在兩個以上帳號時出現", () => {
    const one: GhState = { active: "zuexx", accounts: [acct("zuexx")], ghLogins: [] };
    const two: GhState = { active: "work", accounts: [acct("zuexx"), acct("work")], ghLogins: [] };
    expect(chipAccount(one)).toBeNull();
    expect(chipAccount(two)?.login).toBe("work");
    expect(chipAccount(null)).toBeNull();
  });

  it("已連接的服務", () => {
    const one: GhState = { active: "zuexx", accounts: [acct("zuexx")], ghLogins: [] };
    const none: GhState = { active: null, accounts: [], ghLogins: ["zuexx"] };
    expect(connectedServices(one, [adoAcct("contoso")])).toEqual(["github", "ado"]);
    expect(connectedServices(none, [adoAcct("contoso")])).toEqual(["ado"]);
    expect(connectedServices(one, [])).toEqual(["github"]);
    expect(connectedServices(null, [])).toEqual([]);
  });

  it("選服務：記住的還連著就用它，否則第一個", () => {
    expect(pickService("ado", ["github", "ado"])).toBe("ado");
    expect(pickService("ado", ["github"])).toBe("github");
    expect(pickService(null, ["ado"])).toBe("ado");
    expect(pickService("github", [])).toBeNull();
  });

  it("清單錯誤的白話，帳號失效類附「到設定」", () => {
    expect(listErrText("GH_NET", null)).toEqual({ text: "連不上 GitHub，請檢查網路", settings: false });
    expect(listErrText("GH_AUTH_EXPIRED", "zuexx")).toEqual({ text: "GitHub 帳號 zuexx 已失效，請重新登入", settings: true });
    expect(listErrText("ADO_AUTH", null)).toEqual({ text: "Azure DevOps 權杖失效，請換一組新的", settings: true });
    expect(listErrText("GH_NO_ACCOUNT", null).settings).toBe(true);
    expect(listErrText("GH_TOKEN_UNAVAILABLE:zuexx", "zuexx")).toEqual({ text: adoErrText("GH_TOKEN_UNAVAILABLE:zuexx"), settings: true });
  });

  it("推送／拉取的 toast：有帳號才寫帳號", () => {
    expect(netToast("push", "origin/main", null)).toBe("已推送");
    expect(netToast("push", "origin/main", "zuexx")).toBe("已用 zuexx 推送到 origin/main");
    expect(netToast("force", "origin/main", null)).toBe("已強制推送到 origin/main");
    expect(netToast("force", "origin/main", "zuexx")).toBe("已用 zuexx 強制推送到 origin/main");
    expect(netToast("pull", "origin/main", null)).toBe("已拉取");
    expect(netToast("pull", "origin/main", "zuexx")).toBe("已用 zuexx 拉取 origin/main");
  });

  it("GitLab：每台主機一組排在最後；篩選也比對群組路徑；下載目標依群組路徑分資料夾", () => {
    const list = [gl("gitlab.acme.com", "acme/platform", "web"), ado("contoso", "Shop", "web"), gl("localhost:8929", "acme", "api"), gh("zuexx", "k", "mine")];
    expect(groupRepos(list).map((g) => g.title)).toEqual(["我的", "contoso", "gitlab.acme.com", "localhost:8929"]);
    expect(filterRepos(list, "platform").map((r) => r.key)).toEqual(["gitlab/gitlab.acme.com/acme/platform/web"]);
    expect(cloneTarget("/r", list[0], true, false)).toBe("/r/acme/platform/web");
    expect(cloneTarget("C:\\r", list[0], true, true)).toBe("C:\\r\\acme\\platform\\web");
    expect(cloneTarget("/r", list[0], false, false)).toBe("/r/web");
  });

  it("GitLab 帳號不算 Azure DevOps", () => {
    expect(connectedServices(null, [glAcct("https://gitlab.acme.com")])).toEqual(["gitlab"]);
    expect(connectedServices(null, [adoAcct("contoso"), glAcct("https://gitlab.com")])).toEqual(["ado", "gitlab"]);
  });

  it("GitLab 清單錯誤：連不上提 VPN，權杖類附「到設定」", () => {
    expect(listErrText("GL_UNREACHABLE", null)).toEqual({ text: "連不上 GitLab 主機（VPN 有開嗎？）", settings: false });
    expect(listErrText("GL_AUTH", null).settings).toBe(true);
    expect(listErrText("GL_SCOPE", null).settings).toBe(true);
    expect(adoErrText("CLONE_UNREACHABLE_GITLAB")).toBe("連不上 GitLab（VPN 有開嗎？）");
  });
});

describe("cloneTitle", () => {
  it("GitLab 用群組路徑，跟清單上看到的一樣", () => {
    expect(cloneTitle(gl("gitlab.acme.com", "acme/platform", "web"))).toBe("acme/platform/web");
  });
  it("GitHub 和 Azure DevOps 用擁有者", () => {
    expect(cloneTitle(gh("me", "kumiko", "mine"))).toBe("me/kumiko");
    expect(cloneTitle(ado("contoso", "Web", "site"))).toBe("contoso/site");
  });
});
