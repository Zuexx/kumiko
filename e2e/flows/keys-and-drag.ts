import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";

const FEATURE = ".side .it[data-branch='feature']";
const MAIN = ".side .it[data-branch='main']";

const pointerOnFeature = (s: Ctx["s"], dx: number) =>
  s.exec<boolean>(`const [css, dx] = arguments;
    const el = document.querySelector(css);
    const box = el.getBoundingClientRect();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    const fire = (type, target, cx) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX: cx, clientY: y }));
    fire("pointerdown", el, x);
    fire("pointermove", el, x + dx);
    const dragging = document.body.classList.contains("branch-dragging");
    fire("pointerup", el, x + dx);
    return dragging;`, FEATURE, dx);

export default async ({ s, shot, open, log, untilGit }: Ctx) => {
  const r = Repo.basic("keys-and-drag");
  const other = Repo.basic("keys-and-drag-other");
  await open(r.dir, other.dir);
  await s.wait(".rows .msg", "main 再一筆");

  expect(await pointerOnFeature(s, 3), false, "按住分支移動 3px 還不算拖曳");
  expect(await pointerOnFeature(s, 8), true, "移動超過 5px 才開始拖曳");
  expect(await s.exec<boolean>(`return document.body.classList.contains("branch-dragging");`), false, "放開後結束拖曳");
  log("分支拖曳：超過 5px 才開始");

  await s.drag(FEATURE, FEATURE);
  expect(await s.exec<boolean>(`return document.querySelector(arguments[0]).classList.contains("on");`, FEATURE), false, "放開後瀏覽器送的 click 不會變成聚焦分支");
  await s.click(FEATURE);
  await s.wait(`${FEATURE}.on`);
  await s.click(FEATURE);
  log("拖完放開不會順便聚焦；之後真的點擊照常聚焦");

  await s.drag(FEATURE, MAIN);
  await s.wait(".mconfirm .mmsg textarea");
  await s.keys("Control", "2");
  await s.wait(".rows .msg", "main 再一筆");
  await s.keys("Escape");
  await s.keys("Control", "1");
  await s.wait(".mconfirm .mmsg textarea");
  log("在別的分頁按 Esc，不會關掉這個分頁的確認窗");

  await s.click(".mconfirm .mmsg textarea");
  await s.keys("Enter");
  const text = await s.exec<string>(`return document.querySelector(".mconfirm .mmsg textarea").value;`);
  expect(text.includes("\n"), true, "訊息框裡 Enter 換行");
  expect(!!(await s.find(".mconfirm")), true, "Enter 不會送出");
  await shot("Enter 換行");
  await s.keys("Control", "Enter");
  await s.gone(".mconfirm");
  await untilGit(() => r.git("log", "-1", "--format=%P").split(" ").length === 2, { css: `.rows .row:has(.pill[data-branch="main"])`, text: "Merge" }, "Ctrl+Enter 送出合併");
  expect(r.git("log", "-1", "--format=%P").split(" ").length, 2, "Ctrl+Enter 送出合併");
  log("合併訊息：Enter 換行，Ctrl+Enter 送出");
  await shot("合併後");
};
