export interface Driver {
  find(css: string, text?: string): Promise<unknown>;
  wait(css: string, text?: string, ms?: number): Promise<unknown>;
  gone(css: string, text?: string, ms?: number): Promise<void>;
  click(css: string, text?: string): Promise<void>;
  type(css: string, value: string): Promise<void>;
  keys(...keys: string[]): Promise<void>;
  hover(css: string, text?: string): Promise<void>;
  drag(from: string, to: string): Promise<void>;
  rightClick(css: string, text?: string): Promise<void>;
  exec<T = unknown>(script: string, ...args: unknown[]): Promise<T>;
  text(css: string): Promise<string | null>;
  screenshot(): Promise<Buffer>;
  end(): Promise<void>;
}

export const NAMED_KEYS = [
  "Control", "Shift", "Alt", "Enter", "Escape", "Tab", "F5",
  "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight",
] as const;

export type NamedKey = (typeof NAMED_KEYS)[number];

export const isNamedKey = (k: string): k is NamedKey => (NAMED_KEYS as readonly string[]).includes(k);

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function poll<T>(probe: () => Promise<T | null | undefined | false>, ms: number, timeout: () => string): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const v = await probe();
    if (v) return v;
    if (Date.now() > until) throw new Error(timeout());
    await sleep(150);
  }
}

export const describe = (css: string, text?: string) => `${css}${text ? `「${text}」` : ""}`;
