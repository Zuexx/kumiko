import { describe, isNamedKey, poll, type Driver, type NamedKey } from "./driver.ts";

const W3C_ELEMENT = "element-6066-11e4-a52e-4f735466cecf";

export interface El { id: string }

export class Session implements Driver {
  readonly base: string;
  readonly id: string;
  constructor(base: string, id: string) { this.base = base; this.id = id; }

  static async start(base: string, application: string): Promise<Session> {
    const r = await call<{ sessionId: string }>(base, "POST", "/session", {
      capabilities: { alwaysMatch: { browserName: "wry", "tauri:options": { application } } },
    });
    return new Session(base, r.sessionId);
  }

  cmd<T = unknown>(method: string, path: string, body?: unknown) {
    return call<T>(this.base, method, `/session/${this.id}${path}`, body);
  }

  async end() { await this.cmd("DELETE", "").catch(() => {}); }

  exec<T = unknown>(script: string, ...args: unknown[]): Promise<T> {
    return this.cmd<T>("POST", "/execute/sync", { script, args });
  }

  async find(css: string, text?: string): Promise<El | null> {
    const r = await this.exec<Record<string, string> | null>(
      `const [css, text] = arguments;
       return [...document.querySelectorAll(css)].find((e) => text == null || e.textContent.includes(text)) ?? null;`,
      css, text ?? null);
    return r ? { id: r[W3C_ELEMENT] } : null;
  }

  wait(css: string, text?: string, ms = 10000): Promise<El> {
    return poll(() => this.find(css, text), ms, () => `等不到 ${describe(css, text)}`);
  }

  async gone(css: string, text?: string, ms = 10000) {
    await poll(async () => !(await this.find(css, text)), ms, () => `${describe(css, text)} 一直沒消失`);
  }

  async click(css: string, text?: string) {
    const el = await poll(async () => {
      const r = await this.exec<Record<string, string> | null>(
        `const [css, text] = arguments;
         return [...document.querySelectorAll(css)].find((e) => !e.disabled && (text == null || e.textContent.includes(text))) ?? null;`,
        css, text ?? null);
      return r ? { id: r[W3C_ELEMENT] } : null;
    }, 10000, () => `等不到可以按的 ${describe(css, text)}`);
    await this.cmd("POST", `/element/${el.id}/click`, {});
  }

  async type(css: string, value: string) {
    const el = await this.wait(css);
    const selectAll = `${KEYS.Control}a${KEYS.Control}`;
    await this.cmd("POST", `/element/${el.id}/value`, { text: selectAll + (value || KEYS.Backspace) });
  }

  async keys(...keys: string[]) {
    const code = (k: string) => (isNamedKey(k) ? KEYS[k] : k);
    const down = keys.map((k) => ({ type: "keyDown", value: code(k) }));
    const up = [...keys].reverse().map((k) => ({ type: "keyUp", value: code(k) }));
    await this.cmd("POST", "/actions", { actions: [{ type: "key", id: "kb", actions: [...down, ...up] }] });
    await this.cmd("DELETE", "/actions");
  }

  async hover(css: string, text?: string) {
    const el = await this.wait(css, text);
    await this.cmd("POST", "/actions", { actions: [{ type: "pointer", id: "mouse", parameters: { pointerType: "mouse" }, actions: [
      { type: "pointerMove", origin: { [W3C_ELEMENT]: el.id }, x: 0, y: 0 },
    ] }] });
  }

  async drag(from: string, to: string) {
    const elA = await this.wait(from), elB = await this.wait(to);
    const [a, b] = await this.exec<{ x: number; y: number }[]>(
      `return [...arguments].map((e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; });`,
      { [W3C_ELEMENT]: elA.id }, { [W3C_ELEMENT]: elB.id });
    const at = (p: { x: number; y: number }, dx = 0) => ({ type: "pointerMove", duration: 100, origin: "viewport", x: p.x + dx, y: p.y });
    await this.cmd("POST", "/actions", { actions: [{ type: "pointer", id: "mouse", parameters: { pointerType: "mouse" }, actions: [
      at(a), { type: "pointerDown", button: 0 }, at(a, 12), at(b, 4), at(b), { type: "pointerUp", button: 0 },
    ] }] });
    await this.cmd("DELETE", "/actions");
  }

  async rightClick(css: string, text?: string) {
    const el = await this.wait(css, text);
    await this.cmd("POST", "/actions", { actions: [{ type: "pointer", id: "mouse", parameters: { pointerType: "mouse" }, actions: [
      { type: "pointerMove", origin: { [W3C_ELEMENT]: el.id }, x: 0, y: 0 },
      { type: "pointerDown", button: 2 }, { type: "pointerUp", button: 2 },
    ] }] });
    await this.cmd("DELETE", "/actions");
  }

  text(css: string) {
    return this.exec<string | null>(`return document.querySelector(arguments[0])?.textContent ?? null;`, css);
  }

  async screenshot(): Promise<Buffer> {
    return Buffer.from(await this.cmd<string>("GET", "/screenshot"), "base64");
  }
}

const KEYS: Record<NamedKey, string> = {
  Control: "", Shift: "", Alt: "", Enter: "", Escape: "", Tab: "",
  F5: "",
  Backspace: "", Delete: "", ArrowUp: "", ArrowDown: "", ArrowLeft: "", ArrowRight: "",
};

const sessionCreated = (path: string) => path === "/session";

async function call<T = unknown>(base: string, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { value?: unknown; sessionId?: string };
  const v = json.value as { error?: string; message?: string; sessionId?: string } | undefined;
  if (!res.ok || v?.error) throw new Error(`WebDriver ${method} ${path}: ${v?.error ?? res.status} ${v?.message ?? ""}`.trim());
  return (sessionCreated(path) ? v : json.value) as T;
}
