import { useEffect } from "react";

export function useRootDataset(name: string, value: string) {
  useEffect(() => {
    document.documentElement.dataset[name] = value;
  }, [name, value]);
}
