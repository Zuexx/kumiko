import { afterEach, describe, expect, it } from "vitest";
import { Session } from "./wd.ts";

const REF = "element-6066-11e4-a52e-4f735466cecf";

class JsdomSession extends Session {
  clicked: string[] = [];
  private els: Element[] = [];
  constructor() { super("http://wd", "s"); }
  override async cmd<T>(_method: string, path: string, body?: unknown): Promise<T> {
    const b = body as { script?: string; args?: unknown[] } | undefined;
    if (path === "/execute/sync") {
      const r = new Function(b!.script!)(...b!.args!) as unknown;
      if (!(r instanceof Element)) return r as T;
      this.els.push(r);
      return { [REF]: String(this.els.length - 1) } as T;
    }
    const click = path.match(/^\/element\/(\d+)\/click$/);
    if (click) this.clicked.push(this.els[Number(click[1])].textContent ?? "");
    return undefined as T;
  }
}

afterEach(() => { document.body.innerHTML = ""; });

describe("Session.click", () => {
  it("waits for a disabled button to become enabled, like Playwright, because WebDriver clicks on disabled buttons do nothing", async () => {
    document.body.innerHTML = `<button class="tb" disabled>復原</button>`;
    const s = new JsdomSession();
    setTimeout(() => document.querySelector("button")!.removeAttribute("disabled"), 300);
    const started = Date.now();
    await s.click("button.tb", "復原");
    expect(s.clicked).toEqual(["復原"]);
    expect(Date.now() - started).toBeGreaterThanOrEqual(250);
  });

  it("skips disabled matches and clicks the enabled one", async () => {
    document.body.innerHTML = `<button class="tb" disabled>復原 A</button><button class="tb">復原 B</button>`;
    const s = new JsdomSession();
    await s.click("button.tb", "復原");
    expect(s.clicked).toEqual(["復原 B"]);
  });
});

class TypingSession extends JsdomSession {
  sent: string[] = [];
  cleared = 0;
  override async cmd<T>(method: string, path: string, body?: unknown): Promise<T> {
    if (path.endsWith("/clear")) this.cleared++;
    if (path.endsWith("/value")) this.sent.push((body as { text: string }).text);
    return super.cmd<T>(method, path, body);
  }
}

describe("Session.type", () => {
  it("replaces the text with select-all and typing instead of WebDriver clear, which never fires React's onChange", async () => {
    document.body.innerHTML = `<input value="eta">`;
    const s = new TypingSession();
    await s.type("input", "");
    await s.type("input", "abc");
    expect(s.cleared).toBe(0);
    expect(s.sent).toEqual(["a", "aabc"]);
  });
});
