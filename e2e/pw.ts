import type { Browser, BrowserContext, ElementHandle, Page } from "playwright-core";
import { describe, isNamedKey, poll, type Driver, type NamedKey } from "./driver.ts";
import { installShim, type ShimConfig } from "./browser/shim.ts";

const KEYS: Record<NamedKey, string> = {
  Control: "ControlOrMeta", Shift: "Shift", Alt: "Alt", Enter: "Enter", Escape: "Escape", Tab: "Tab",
  F5: "F5",
  Backspace: "Backspace", Delete: "Delete", ArrowUp: "ArrowUp", ArrowDown: "ArrowDown", ArrowLeft: "ArrowLeft", ArrowRight: "ArrowRight",
};

const NAVIGATED = /Execution context was destroyed|navigation|Target page, context or browser has been closed/;

export class PwDriver implements Driver {
  readonly context: BrowserContext;
  readonly page: Page;
  constructor(context: BrowserContext, page: Page) {
    this.context = context;
    this.page = page;
    page.on("pageerror", (e) => console.log(`  [頁面錯誤] ${e.message}`));
  }

  static async start(browser: Browser, url: string, shim: ShimConfig): Promise<PwDriver> {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-TW", permissions: ["clipboard-read", "clipboard-write"] });
    await context.addInitScript(installShim, shim);
    const page = await context.newPage();
    await page.goto(url);
    return new PwDriver(context, page);
  }

  async end() { await this.context.close().catch(() => {}); }

  async exec<T = unknown>(script: string, ...args: unknown[]): Promise<T> {
    try {
      return (await this.page.evaluate(
        ([src, a]) => new Function(src).apply(null, a),
        [script, args] as const,
      )) as T;
    } catch (e) {
      if (e instanceof Error && NAVIGATED.test(e.message)) return undefined as T;
      throw e;
    }
  }

  async handle(css: string, text?: string): Promise<ElementHandle | null> {
    try {
      const h = await this.page.evaluateHandle(
        ([c, t]) => [...document.querySelectorAll(c)].find((e) => t == null || (e.textContent ?? "").includes(t)) ?? null,
        [css, text ?? null] as const,
      );
      const el = h.asElement();
      if (!el) await h.dispose();
      return el;
    } catch (e) {
      if (e instanceof Error && NAVIGATED.test(e.message)) return null;
      throw e;
    }
  }

  async find(css: string, text?: string): Promise<ElementHandle | null> {
    return this.handle(css, text);
  }

  wait(css: string, text?: string, ms = 10000): Promise<ElementHandle> {
    return poll(() => this.handle(css, text), ms, () => `等不到 ${describe(css, text)}`);
  }

  async gone(css: string, text?: string, ms = 10000) {
    await poll(async () => !(await this.handle(css, text)), ms, () => `${describe(css, text)} 一直沒消失`);
  }

  async click(css: string, text?: string) {
    await (await this.wait(css, text)).click();
  }

  async type(css: string, value: string) {
    await (await this.wait(css)).fill(value);
  }

  async keys(...keys: string[]) {
    const code = (k: string) => (isNamedKey(k) ? KEYS[k] : k);
    for (const k of keys) await this.page.keyboard.down(code(k));
    for (const k of [...keys].reverse()) await this.page.keyboard.up(code(k));
  }

  async hover(css: string, text?: string) {
    await (await this.wait(css, text)).hover();
  }

  async drag(from: string, to: string) {
    const center = async (css: string) => {
      const box = await (await this.wait(css)).boundingBox();
      if (!box) throw new Error(`${css} 沒有畫在畫面上`);
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const a = await center(from), b = await center(to);
    const m = this.page.mouse;
    await m.move(a.x, a.y, { steps: 4 });
    await m.down();
    await m.move(a.x + 12, a.y, { steps: 4 });
    await m.move(b.x + 4, b.y, { steps: 8 });
    await m.move(b.x, b.y, { steps: 4 });
    await m.up();
  }

  async rightClick(css: string, text?: string) {
    await (await this.wait(css, text)).click({ button: "right" });
  }

  text(css: string) {
    return this.exec<string | null>(`return document.querySelector(arguments[0])?.textContent ?? null;`, css);
  }

  screenshot(): Promise<Buffer> {
    return this.page.screenshot();
  }
}
