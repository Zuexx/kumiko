import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "../harness.ts";

const readLogs = (dir: string) =>
  existsSync(dir)
    ? readdirSync(dir).filter((f) => f.endsWith(".log")).map((f) => readFileSync(join(dir, f), "utf8")).join("\n")
    : "";

export default async ({ s, home, reset, log, skip, untilGit }: Ctx) => {
  if (home === null) return skip("只有瀏覽器模式能讀 bridge 的 log");
  const logs = join(home, "logs");
  await reset();
  await s.wait(".brand", "Kumiko");

  const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const thrown = `uncaught-marker-${id}`;
  const rejected = `rejection-marker-${id}`;
  await s.exec(`const [thrown, rejected] = arguments;
    setTimeout(() => { throw new Error(thrown); });
    Promise.reject(new Error(rejected));`, thrown, rejected);

  await untilGit(() => {
    const text = readLogs(logs);
    return text.includes(`Uncaught error: Error: ${thrown}`) && text.includes(`Unhandled rejection: Error: ${rejected}`);
  }, { css: ".brand", text: "Kumiko" }, "前端沒接住的錯誤和 Promise 拒絕都要寫進 bridge 的 log");
  log("沒接住的錯誤和 Promise 拒絕都進了 log，含 stack");
};
