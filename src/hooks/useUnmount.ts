import { useEffect, useEffectEvent } from "react";

export function useUnmount(run: () => void) {
  const onUnmount = useEffectEvent(run);
  useEffect(() => () => onUnmount(), []);
}
