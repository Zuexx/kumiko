import type { ForgeResult, PrSummary } from "./ipc/types";

export type Provider = "github" | "ado";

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
};

export const prProvider = (pr: Pick<PrSummary, "ado">): Provider => (pr.ado ? "ado" : "github");

export function forgeProvider(f: ForgeResult): Provider | null {
  switch (f.kind) {
    case "ado":
    case "adoNoAccount":
    case "adoAuth":
      return "ado";
    case "notGithub":
      return null;
    default:
      return "github";
  }
}

export const connectedProvider = (f: { kind: "ok" | "ado" }): Provider => (f.kind === "ado" ? "ado" : "github");

export const prNum = (n: number, p: Provider) => `${caps[p].prefix}${n}`;
