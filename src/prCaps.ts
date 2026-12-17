import type { ForgeResult, PrSummary } from "./ipc/types";

export type Provider = "github" | "ado" | "gitlab";

export interface PrCaps {
  name: string;
  prefix: "#" | "!";
  lineComments: boolean;
  votes: boolean;
  localDiff: boolean;
  reviewerSearch: boolean;
}

export const caps: Record<Provider, PrCaps> = {
  github: { name: "GitHub", prefix: "#", lineComments: false, votes: false, localDiff: false, reviewerSearch: false },
  ado: { name: "Azure DevOps", prefix: "!", lineComments: true, votes: true, localDiff: true, reviewerSearch: true },
  gitlab: { name: "GitLab", prefix: "!", lineComments: true, votes: false, localDiff: true, reviewerSearch: true },
};

export const prProvider = (pr: Pick<PrSummary, "ado" | "gitlab">): Provider => (pr.ado ? "ado" : pr.gitlab ? "gitlab" : "github");

export function forgeProvider(f: ForgeResult): Provider | null {
  switch (f.kind) {
    case "ado":
    case "adoNoAccount":
    case "adoAuth":
      return "ado";
    case "gitlab":
    case "gitlabNoAccount":
    case "gitlabAuth":
    case "gitlabUnreachable":
      return "gitlab";
    case "notGithub":
    case "gitlabUnmatchedHost":
      return null;
    default:
      return "github";
  }
}

export const connectedProvider = (f: { kind: "ok" | "ado" | "gitlab" }): Provider => (f.kind === "ok" ? "github" : f.kind);

export const prNum = (n: number, p: Provider) => `${caps[p].prefix}${n}`;
