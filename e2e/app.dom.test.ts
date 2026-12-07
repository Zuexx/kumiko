import { beforeEach, describe, expect, it } from "vitest";
import { app } from "./app.ts";
import type { Driver } from "./driver.ts";
import type { BaseCtx } from "./harness.ts";

const reloads: string[] = [];
const s = {
  exec: async (script: string, ...args: unknown[]) =>
    new Function("location", "args", `return (function () { ${script} }).apply(null, args);`)({ reload() {} }, args),
} as unknown as Driver;
const ctx = app.extend({ s } as BaseCtx, async (until) => { reloads.push(until); });

beforeEach(() => {
  localStorage.clear();
  reloads.length = 0;
});

describe("kumiko app", () => {
  it("open() starts from clean storage with the given repos as tabs and waits for the commit rows", async () => {
    localStorage.setItem("kumiko.theme", "dark");
    await ctx.open("/r/a", "/r/b");
    expect({ ...localStorage }).toEqual({
      "kumiko.lang": "zh",
      "kumiko.tabs": JSON.stringify(["/r/a", "/r/b"]),
      "kumiko.activeTab": JSON.stringify("/r/a"),
    });
    expect(reloads).toEqual([".rows"]);
  });

  it("prefs() adds settings on top of what is already stored and waits for the commit rows", async () => {
    localStorage.setItem("kumiko.lang", "zh");
    await ctx.prefs({ "kumiko.theme": "dark" });
    expect({ ...localStorage }).toEqual({ "kumiko.lang": "zh", "kumiko.theme": "dark" });
    expect(reloads).toEqual([".rows"]);
  });
});
