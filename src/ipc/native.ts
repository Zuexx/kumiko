import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { homeDir as tauriHomeDir } from "@tauri-apps/api/path";
import { getVersion } from "@tauri-apps/api/app";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrentWebview, type DragDropEvent } from "@tauri-apps/api/webview";
import type { UnlistenFn } from "@tauri-apps/api/event";

export type { DragDropEvent, UnlistenFn };

export interface PickFolderOptions { title: string; defaultPath?: string }

export async function pickFolder(opts: PickFolderOptions): Promise<string | null> {
  const dir = await open({ directory: true, ...opts });
  return typeof dir === "string" ? dir : null;
}

export const openExternal = (url: string): Promise<void> => openUrl(url);
export const homeDir = (): Promise<string> => tauriHomeDir();
export const appVersion = (): Promise<string> => getVersion();
export const setWindowTitle = (title: string): Promise<void> => getCurrentWindow().setTitle(title);
export const onDragDrop = (cb: (e: DragDropEvent) => void): Promise<UnlistenFn> =>
  getCurrentWebview().onDragDropEvent((e) => cb(e.payload));
