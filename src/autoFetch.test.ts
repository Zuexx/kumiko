import { describe, expect, it } from "vitest";
import { fetchDue, fetchProblem, fetchSub, loadFetchInterval, saveFetchInterval } from "./autoFetch";

describe("什麼時候該擷取", () => {
  const min = 60_000;
  it("距離上次超過間隔才擷取；還沒擷取過就馬上擷取", () => {
    expect(fetchDue({ now: 10 * min, last: 0, minutes: 10, paused: false })).toBe(true);
    expect(fetchDue({ now: 10 * min, last: 1 * min, minutes: 10, paused: false })).toBe(false);
    expect(fetchDue({ now: 11 * min, last: 1 * min, minutes: 10, paused: false })).toBe(true);
    expect(fetchDue({ now: 5, last: null, minutes: 10, paused: false })).toBe(true);
  });
  it("關閉或暫停時不擷取", () => {
    expect(fetchDue({ now: 99 * min, last: 0, minutes: 0, paused: false })).toBe(false);
    expect(fetchDue({ now: 99 * min, last: 0, minutes: 10, paused: true })).toBe(false);
  });
});

describe("失敗的原因", () => {
  it("需要登入", () => {
    expect(fetchProblem("fatal: could not read Username for 'https://github.com': terminal prompts disabled")).toBe("auth");
    expect(fetchProblem("remote: Invalid username or password.\nfatal: Authentication failed for 'https://x'")).toBe("auth");
    expect(fetchProblem("git@github.com: Permission denied (publickey).")).toBe("auth");
  });
  it("連不上", () => {
    expect(fetchProblem("fatal: unable to access 'https://x/': Could not resolve host: github.com")).toBe("offline");
    expect(fetchProblem("ssh: connect to host github.com port 22: Connection timed out")).toBe("offline");
  });
  it("其他", () => {
    expect(fetchProblem("fatal: 'origin' does not appear to be a git repository")).toBe("other");
  });
});

describe("按鈕下方的字", () => {
  const now = 1_000_000_000_000;
  it("擷取中、失敗、上次時間", () => {
    expect(fetchSub({ busy: true, last: null, problem: null }, now)).toBe("擷取中…");
    expect(fetchSub({ busy: false, last: now - 1000, problem: "auth" }, now)).toBe("需要登入");
    expect(fetchSub({ busy: false, last: now - 1000, problem: "offline" }, now)).toBe("連不上");
    expect(fetchSub({ busy: false, last: now - 1000, problem: "other" }, now)).toBe("擷取失敗");
    expect(fetchSub({ busy: false, last: now - 5_000, problem: null }, now)).toBe("剛剛");
    expect(fetchSub({ busy: false, last: now - 3 * 60_000, problem: null }, now)).toBe("3 分鐘前");
    expect(fetchSub({ busy: false, last: null, problem: null }, now)).toBe("");
  });
});

describe("設定", () => {
  it("預設 10 分鐘，只接受 0／5／10／30", () => {
    const m = new Map<string, string>();
    const kv = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(loadFetchInterval(kv)).toBe(10);
    saveFetchInterval(0, kv);
    expect(loadFetchInterval(kv)).toBe(0);
    m.set("kumiko.fetchInterval", "7");
    expect(loadFetchInterval(kv)).toBe(10);
  });
});
