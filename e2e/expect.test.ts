import { describe, expect as vexpect, it } from "vitest";
import { expect } from "./expect.ts";

describe("expect", () => {
  it("ignores object key order because WebDriver may return keys in a different order than the script built them", () => {
    vexpect(() => expect({ inside: true, scrolls: true }, { scrolls: true, inside: true }, "x")).not.toThrow();
    vexpect(() => expect([{ b: 1, a: { d: 2, c: 3 } }], [{ a: { c: 3, d: 2 }, b: 1 }], "x")).not.toThrow();
  });

  it("still fails on different values and on different array order", () => {
    vexpect(() => expect({ a: 1 }, { a: 2 }, "值")).toThrow("值：期望 {\"a\":2}，實際 {\"a\":1}");
    vexpect(() => expect(["a", "b"], ["b", "a"], "順序")).toThrow();
  });
});
