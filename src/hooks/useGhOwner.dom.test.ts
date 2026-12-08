import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useGhOwner } from "./useGhOwner";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

const owners: Record<string, string[]> = { octo: ["octo", "acme"], bob: ["bob"] };
let active = "octo";
vi.mock("../ipc/bindings", async (orig) => ({
  ...(await orig<typeof import("../ipc/bindings")>()),
  commands: { ghNewRepoOwners: () => Promise.resolve({ login: active, owners: owners[active] }) },
}));

let root: Root | null = null;
afterEach(() => { act(() => root?.unmount()); root = null; });

function harness() {
  const seen: ReturnType<typeof useGhOwner>[] = [];
  function Probe({ login }: { login: string | null }) {
    seen.push(useGhOwner(login));
    return null;
  }
  root = createRoot(document.createElement("div"));
  const render = async (login: string | null) => {
    if (login) active = login;
    await act(async () => root!.render(createElement(Probe, { login })));
  };
  return { last: () => seen[seen.length - 1], render };
}

describe("useGhOwner", () => {
  it("預設用目前帳號，讀到清單後可以選組織", async () => {
    const h = harness();
    await h.render("octo");
    expect(h.last()).toMatchObject({ owner: "octo", owners: ["octo", "acme"] });
    await act(async () => h.last().pick("acme"));
    expect(h.last().owner).toBe("acme");
  });

  it("換帳號後之前選的組織不算數", async () => {
    const h = harness();
    await h.render("octo");
    await act(async () => h.last().pick("acme"));
    await h.render("bob");
    expect(h.last()).toMatchObject({ owner: "bob", owners: ["bob"] });
  });

  it("reset 回到目前帳號", async () => {
    const h = harness();
    await h.render("octo");
    await act(async () => h.last().pick("acme"));
    await act(async () => h.last().reset());
    expect(h.last().owner).toBe("octo");
  });
});
