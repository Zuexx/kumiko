import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";

const DOT = "data:image/svg+xml;base64," + Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#e11d48"/></svg>`).toString("base64");

const pr = (number: number, title: string, login: string, avatar: string) => ({
  number, title, url: `https://example.invalid/pr/${number}`, isDraft: false, updatedAt: "2026-12-01T00:00:00Z",
  author: { login, avatar }, head: `feat-${number}`, base: "main", crossRepo: false, reviewDecision: null, requested: [],
  mergeable: "MERGEABLE", mergeState: "CLEAN", autoMerge: false, viewerIsAuthor: false, checks: [],
});

const avatars = (s: Ctx["s"]) => s.exec<{ tag: string; src: string | null; text: string }[]>(
  `return [...document.querySelectorAll(".prs .pr-it .who .av")].map((e) => ({ tag: e.tagName, src: e.getAttribute("src"), text: e.textContent }));`,
);

export default async ({ s, shot, open, fake, log }: Ctx) => {
  const r = Repo.basic("avatar");
  await fake("forge_repo", { kind: "ok", repo: { host: "github.com", owner: "kumiko", name: "avatar", defaultBranch: "main", mergeWays: ["merge"], autoMerge: false, viewer: "me" } });
  await fake("pr_list", [
    pr(1, "Azure 頭像", "ado-user", "ado:https://dev.azure.invalid/avatar/1"),
    pr(2, "壞掉的頭像", "broken", "http://127.0.0.1:9/avatar.png"),
    pr(3, "沒有頭像", "plain", ""),
  ]);
  await fake("ado_avatar", DOT);
  await open(r.dir);

  await s.wait(".prs .pr-it", "沒有頭像");
  await s.wait(".prs .pr-it .who img.av");
  for (let i = 0; i < 50 && (await avatars(s))[1]?.tag !== "SPAN"; i++) await new Promise((ok) => setTimeout(ok, 100));
  expect(await avatars(s), [
    { tag: "IMG", src: DOT, text: "" },
    { tag: "SPAN", src: null, text: "B" },
    { tag: "SPAN", src: null, text: "P" },
  ], "三種頭像");
  log("Azure DevOps 頭像經後端取回；圖片載入失敗改顯示縮寫；沒有頭像顯示縮寫");
  await shot("PR 清單頭像");
};
