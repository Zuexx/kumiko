import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { CloneProgress, UpdateProgress } from "./api";

export interface Events {
  "clone-progress": CloneProgress;
  "update-progress": UpdateProgress;
  "show-about": null;
}

export function onEvent<K extends keyof Events>(name: K, cb: (payload: Events[K]) => void): Promise<UnlistenFn> {
  return listen<Events[K]>(name, (e) => cb(e.payload));
}
