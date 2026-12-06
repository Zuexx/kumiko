import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";

const until = async (probe: () => boolean) => {
  for (let i = 0; i < 100 && !probe(); i++) await new Promise((ok) => setTimeout(ok, 100));
};

export default async ({ s, shot, open, log }: Ctx) => {
  const r = Repo.basic("undo-steps");
  await open(r.dir);
  r.commit("外面的一");
  r.commit("外面的二");
  await s.wait(".rows .msg", "外面的二");
  const head = () => r.git("log", "-1", "--format=%s");

  await s.click(".dd");
  await s.wait(".undo-row", "外面的一");
  await s.hover(".undo-drop .undo-row", "外面的一");
  await s.click(".undo-drop .undo-row .back", "退回到這一步之前");
  await s.wait(".undo-dlg .mtitle", "退回 2 步");
  await shot("退回兩步確認");
  await s.keys("Escape");
  await s.gone(".undo-dlg");
  expect(head(), "外面的二", "Esc 取消");
  log("退回兩步：確認窗列出兩步，Esc 取消");

  if (!(await s.find(".undo-drop"))) await s.click(".dd");
  await s.hover(".undo-drop .undo-row", "外面的一");
  await s.click(".undo-drop .undo-row .back", "退回到這一步之前");
  await s.wait(".undo-dlg");
  await s.keys("Enter");
  await s.gone(".undo-dlg");
  await until(() => head() === "main 再一筆");
  expect(head(), "main 再一筆", "Enter 確定退回兩步");
  log("Enter 確定，退回到兩步之前");
  await shot("退回後");

  if (!(await s.find(".undo-drop"))) await s.click(".dd");
  await s.wait(".undo-drop");
  await s.click(".rows .row", "main 再一筆");
  await s.gone(".undo-drop");
  log("點操作歷史外面：關掉");
};
