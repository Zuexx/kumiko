import { useEffect } from "react";
import { setWindowTitle } from "../ipc/native";

export function useWindowTitle(title: string) {
  useEffect(() => {
    setWindowTitle(title).catch(() => {});
  }, [title]);
}
