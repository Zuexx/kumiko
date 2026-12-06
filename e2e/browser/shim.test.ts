import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installShim, type ShimConfig } from "./shim.ts";

type Handler = (data: unknown) => void;

interface Internals {
  invoke(cmd: string, args?: unknown): Promise<unknown>;
  transformCallback(cb: Handler, once?: boolean): number;
  runCallback(id: number, data: unknown): void;
  plugins: { path: { sep: string; delimiter: string } };
  metadata: { currentWindow: { label: string } };
}

class FakeEventSource {
  static last: FakeEventSource | null = null;
  url: string;
  onmessage: ((m: { data: string }) => void) | null = null;
  constructor(url: string) { this.url = url; FakeEventSource.last = this; }
  push(event: string, payload: unknown) { this.onmessage?.({ data: JSON.stringify({ event, payload }) }); }
}

const CFG: ShimConfig = { token: "tok", fakesKey: "fakes", sep: "/", delimiter: ":" };
let fetchMock: ReturnType<typeof vi.fn>;
let store: Map<string, string>;

const g = globalThis as unknown as { __TAURI_INTERNALS__: Internals; __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener(e: string, id: number): void }; __e2eOpened: string[]; __e2eFaked: { cmd: string; args: unknown }[] };
const tauri = () => g.__TAURI_INTERNALS__;

function respond(status: number, body: unknown, type = "application/json") {
  fetchMock.mockResolvedValueOnce(new Response(type.startsWith("application/json") ? JSON.stringify(body) : (body as BodyInit), { status, headers: { "content-type": type } }));
}

beforeEach(() => {
  fetchMock = vi.fn();
  store = new Map();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
  vi.stubGlobal("window", globalThis);
  installShim(CFG);
});

afterEach(() => { vi.unstubAllGlobals(); });

describe("browser shim", () => {
  it("sends commands to the bridge with the token and returns the JSON result", async () => {
    respond(200, { branch: "main" });
    await expect(tauri().invoke("status", { repo: "/r" })).resolves.toEqual({ branch: "main" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/invoke/status");
    expect(init.method).toBe("POST");
    expect(init.headers["x-bridge-token"]).toBe("tok");
    expect(JSON.parse(init.body)).toEqual({ repo: "/r" });
  });

  it("rejects with the backend's error value like Tauri does", async () => {
    respond(500, "這個資料夾不是 git 儲存庫");
    await expect(tauri().invoke("open_repo", { path: "/x" })).rejects.toBe("這個資料夾不是 git 儲存庫");
  });

  it("encodes plugin command names", async () => {
    respond(200, "0.1.0");
    await tauri().invoke("plugin:app|version");
    expect(fetchMock.mock.calls[0][0]).toBe("/invoke/plugin%3Aapp%7Cversion");
  });

  it("delivers SSE events to listeners until they unlisten", async () => {
    expect(FakeEventSource.last?.url).toBe("/events?token=tok");
    const got: unknown[] = [];
    const handler = tauri().transformCallback((e) => got.push(e));
    const eventId = (await tauri().invoke("plugin:event|listen", { event: "clone-progress", target: { kind: "Any" }, handler })) as number;
    FakeEventSource.last?.push("clone-progress", { percent: 10 });
    FakeEventSource.last?.push("show-about", null);
    expect(got).toEqual([{ event: "clone-progress", id: eventId, payload: { percent: 10 } }]);
    g.__TAURI_EVENT_PLUGIN_INTERNALS__.unregisterListener("clone-progress", eventId);
    await tauri().invoke("plugin:event|unlisten", { event: "clone-progress", eventId });
    FakeEventSource.last?.push("clone-progress", { percent: 20 });
    expect(got).toHaveLength(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("emit from the page reaches local listeners without the bridge", async () => {
    const got: unknown[] = [];
    const handler = tauri().transformCallback((e) => got.push(e));
    await tauri().invoke("plugin:event|listen", { event: "x", target: { kind: "Any" }, handler });
    await tauri().invoke("plugin:event|emit", { event: "x", payload: 1 });
    expect(got).toMatchObject([{ event: "x", payload: 1 }]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("cancels native dialogs and records external links instead of opening them", async () => {
    await expect(tauri().invoke("plugin:dialog|open", { options: {} })).resolves.toBeNull();
    await expect(tauri().invoke("plugin:opener|open_url", { url: "https://example.com" })).resolves.toBeNull();
    expect(g.__e2eOpened).toEqual(["https://example.com"]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers faked commands from sessionStorage without calling the bridge", async () => {
    store.set("fakes", JSON.stringify({ pr_list: [{ number: 7 }] }));
    await expect(tauri().invoke("pr_list", { repo: "/r" })).resolves.toEqual([{ number: 7 }]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("records the arguments of faked commands in order", async () => {
    store.set("fakes", JSON.stringify({ pr_list: [], pr_create: 9 }));
    await tauri().invoke("pr_list", { repo: "/r" });
    await tauri().invoke("pr_create", { repo: "/r", title: "t" });
    expect(g.__e2eFaked).toEqual([{ cmd: "pr_list", args: { repo: "/r" } }, { cmd: "pr_create", args: { repo: "/r", title: "t" } }]);
  });

  it("rejects faked commands whose value is { $reject }", async () => {
    store.set("fakes", JSON.stringify({ pr_detail: { $reject: "GH_AUTH" } }));
    await expect(tauri().invoke("pr_detail", { repo: "/r", number: 1 })).rejects.toBe("GH_AUTH");
  });

  it("never settles faked commands whose value is { $hold }", async () => {
    store.set("fakes", JSON.stringify({ clone_repo: { $hold: true } }));
    const settled = vi.fn();
    void tauri().invoke("clone_repo", { job: "j" }).then(settled, settled);
    await new Promise((r) => setTimeout(r, 20));
    expect(settled).not.toHaveBeenCalled();
  });

  it("one-shot callbacks run once", () => {
    const cb = vi.fn();
    const id = tauri().transformCallback(cb, true);
    tauri().runCallback(id, 1);
    tauri().runCallback(id, 2);
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it("exposes the path separators and window labels the api package reads", () => {
    expect(tauri().plugins.path).toEqual({ sep: "/", delimiter: ":" });
    expect(tauri().metadata.currentWindow.label).toBe("main");
  });
});
