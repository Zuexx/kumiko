import { homeDir } from "../ipc/native";
import { useLoad } from "./useLoad";

const HOME = { dir: "home" };

export function useHomeDir(): string {
  return useLoad(HOME, homeDir).data ?? "";
}
