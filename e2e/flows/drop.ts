import type { Ctx } from "../harness.ts";
import { Repo } from "../repo.ts";
import { expect } from "../expect.ts";
import { emit, welcome } from "../fakes.ts";

const T = ".page:not(.hidden) .rtabs";

export default async ({ s, mode, shot, log, skip }: Ctx) => {
  if (mode === "app") skip("拖放事件用替身發，只在瀏覽器模式跑");
  const r = Repo.basic("drop-me");
  await welcome(s);
  const at = { x: 200, y: 200 };

  await emit(s, "tauri://drag-enter", { paths: [r.dir], position: at });
  await s.wait(".welcome.dragging .dropzone");
  await emit(s, "tauri://drag-over", { position: at });
  await shot("拖進視窗");
  await emit(s, "tauri://drag-leave", null);
  await s.gone(".welcome .dropzone");
  log("拖進來出現放開提示，拖出去提示消失");

  await emit(s, "tauri://drag-enter", { paths: [r.dir], position: at });
  await s.wait(".welcome .dropzone");
  await emit(s, "tauri://drag-drop", { paths: [r.dir], position: at });
  await s.wait(".page:not(.hidden) .rows .row");
  await s.wait(`${T} .rt.on`, "drop-me");
  expect(await s.find(".dropzone"), null, "放開後提示消失");
  log("放開資料夾就開成分頁");
};
