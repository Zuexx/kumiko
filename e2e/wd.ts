// 最小的 W3C WebDriver 用戶端：只做 Kumiko 實測用得到的幾個指令，不另外裝套件。
const W3C_ELEMENT = "element-6066-11e4-a52e-4f735466cecf";

export interface El { id: string }

export class Session {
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

  end() { return this.cmd("DELETE", "").catch(() => {}); }

  /** 在網頁裡跑一段程式，回傳結果（程式內用 arguments[i] 取參數） */
  exec<T = unknown>(script: string, ...args: unknown[]): Promise<T> {
    return this.cmd<T>("POST", "/execute/sync", { script, args });
  }

  /** 找符合 CSS 的第一個元素，`text` 給了就只算文字含有它的 */
  async find(css: string, text?: string): Promise<El | null> {
    const r = await this.exec<Record<string, string> | null>(
      `const [css, text] = arguments;
       return [...document.querySelectorAll(css)].find((e) => text == null || e.textContent.includes(text)) ?? null;`,
      css, text ?? null);
    return r ? { id: r[W3C_ELEMENT] } : null;
  }

  /** 等到元素出現（預設 10 秒） */
  async wait(css: string, text?: string, ms = 10000): Promise<El> {
    const until = Date.now() + ms;
    for (;;) {
      const el = await this.find(css, text);
      if (el) return el;
      if (Date.now() > until) throw new Error(`等不到 ${css}${text ? `「${text}」` : ""}`);
      await sleep(150);
    }
  }

  /** 等到元素消失 */
  async gone(css: string, text?: string, ms = 10000) {
    const until = Date.now() + ms;
    while (await this.find(css, text)) {
      if (Date.now() > until) throw new Error(`${css}${text ? `「${text}」` : ""} 一直沒消失`);
      await sleep(150);
    }
  }

  async click(css: string, text?: string) {
    const el = await this.wait(css, text);
    await this.cmd("POST", `/element/${el.id}/click`, {});
  }

  /** 清空輸入框再打字 */
  async type(css: string, value: string) {
    const el = await this.wait(css);
    await this.cmd("POST", `/element/${el.id}/clear`, {});
    await this.cmd("POST", `/element/${el.id}/value`, { text: value });
  }

  /** 按鍵組合，例如 keys("Control", "o")；特殊鍵用 W3C 碼 */
  async keys(...keys: string[]) {
    const code = (k: string) => KEYS[k] ?? k;
    const down = keys.map((k) => ({ type: "keyDown", value: code(k) }));
    const up = [...keys].reverse().map((k) => ({ type: "keyUp", value: code(k) }));
    await this.cmd("POST", "/actions", { actions: [{ type: "key", id: "kb", actions: [...down, ...up] }] });
    await this.cmd("DELETE", "/actions");
  }

  /** 滑鼠移到元素上（滑過才出現的按鈕要先這樣） */
  async hover(css: string, text?: string) {
    const el = await this.wait(css, text);
    await this.cmd("POST", "/actions", { actions: [{ type: "pointer", id: "mouse", parameters: { pointerType: "mouse" }, actions: [
      { type: "pointerMove", origin: { [W3C_ELEMENT]: el.id }, x: 0, y: 0 },
    ] }] });
  }

  /** 按住 from 拖到 to 放開（分支拖放合併） */
  async drag(from: string, to: string) {
    const a = await this.wait(from), b = await this.wait(to);
    const at = (el: El, x = 0) => ({ type: "pointerMove", duration: 100, origin: { [W3C_ELEMENT]: el.id }, x, y: 0 });
    await this.cmd("POST", "/actions", { actions: [{ type: "pointer", id: "mouse", parameters: { pointerType: "mouse" }, actions: [
      at(a), { type: "pointerDown", button: 0 }, at(a, 12), at(b, 4), at(b), { type: "pointerUp", button: 0 },
    ] }] });
    await this.cmd("DELETE", "/actions");
  }

  /** 右鍵點元素 */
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

  /** 整個視窗截圖，回傳 PNG */
  async screenshot(): Promise<Buffer> {
    return Buffer.from(await this.cmd<string>("GET", "/screenshot"), "base64");
  }
}

const KEYS: Record<string, string> = {
  Control: "", Shift: "", Alt: "", Enter: "", Escape: "", Tab: "",
  F5: "",
  Backspace: "", Delete: "", ArrowUp: "", ArrowDown: "", ArrowLeft: "", ArrowRight: "",
};

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function call<T = unknown>(base: string, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { value?: unknown; sessionId?: string };
  const v = json.value as { error?: string; message?: string; sessionId?: string } | undefined;
  if (!res.ok || v?.error) throw new Error(`WebDriver ${method} ${path}: ${v?.error ?? res.status} ${v?.message ?? ""}`.trim());
  // 建立連線的回應：sessionId 在 value 裡
  return (path === "/session" ? v : json.value) as T;
}
