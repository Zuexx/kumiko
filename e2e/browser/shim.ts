export interface ShimConfig {
  token: string;
  fakesKey: string;
  sep: string;
  delimiter: string;
}

export function installShim(cfg: ShimConfig): void {
  type Callback = (data: unknown) => unknown;
  type Args = Record<string, unknown> | undefined;
  const w = window as unknown as Record<string, unknown>;
  const callbacks = new Map<number, Callback>();
  const listeners = new Map<string, Map<number, number>>();
  let nextCallback = 1;
  let nextEvent = 1;
  const opened: string[] = [];
  const faked: { cmd: string; args: Args }[] = [];

  const transformCallback = (cb: Callback | undefined, once = false) => {
    const id = nextCallback++;
    callbacks.set(id, (data) => {
      if (once) callbacks.delete(id);
      return cb?.(data);
    });
    return id;
  };

  const dispatch = (event: string, payload: unknown) => {
    for (const [eventId, handler] of listeners.get(event) ?? []) callbacks.get(handler)?.({ event, id: eventId, payload });
  };

  const unregisterListener = (event: string, eventId: number) => {
    const forEvent = listeners.get(event);
    const handler = forEvent?.get(eventId);
    forEvent?.delete(eventId);
    if (handler !== undefined) callbacks.delete(handler);
  };

  const fakes = (): Record<string, unknown> => JSON.parse(sessionStorage.getItem(cfg.fakesKey) ?? "{}");

  const local: Record<string, (args: Args) => unknown> = {
    "plugin:event|listen": (args) => {
      const event = String(args?.event);
      const eventId = nextEvent++;
      if (!listeners.has(event)) listeners.set(event, new Map());
      listeners.get(event)?.set(eventId, Number(args?.handler));
      return eventId;
    },
    "plugin:event|unlisten": (args) => {
      unregisterListener(String(args?.event), Number(args?.eventId));
      return null;
    },
    "plugin:event|emit": (args) => {
      dispatch(String(args?.event), args?.payload ?? null);
      return null;
    },
    "plugin:event|emit_to": (args) => {
      dispatch(String(args?.event), args?.payload ?? null);
      return null;
    },
  };

  const invoke = async (cmd: string, args?: Args): Promise<unknown> => {
    if (cmd in local) return local[cmd](args);
    if (cmd.startsWith("plugin:dialog|")) return null;
    if (cmd.startsWith("plugin:opener|")) {
      opened.push(String(args?.url ?? args?.path ?? ""));
      return null;
    }
    const canned = fakes();
    if (cmd in canned) {
      faked.push({ cmd, args });
      const v = canned[cmd] as { $reject?: unknown; $hold?: true } | null;
      if (v !== null && typeof v === "object" && "$reject" in v) throw v.$reject;
      if (v !== null && typeof v === "object" && "$hold" in v) return new Promise(() => {});
      return v;
    }
    const res = await fetch(`/invoke/${encodeURIComponent(cmd)}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-bridge-token": cfg.token },
      body: JSON.stringify(args ?? {}),
    });
    const isJson = (res.headers.get("content-type") ?? "").startsWith("application/json");
    const value = isJson ? await res.json() : await res.arrayBuffer();
    if (!res.ok) throw value;
    return value;
  };

  const events = new EventSource(`/events?token=${encodeURIComponent(cfg.token)}`);
  events.onmessage = (m: MessageEvent<string>) => {
    const { event, payload } = JSON.parse(m.data) as { event: string; payload: unknown };
    dispatch(event, payload);
  };

  w.__e2eOpened = opened;
  w.__e2eFaked = faked;
  w.__TAURI_INTERNALS__ = {
    invoke,
    transformCallback,
    unregisterCallback: (id: number) => callbacks.delete(id),
    runCallback: (id: number, data: unknown) => callbacks.get(id)?.(data),
    callbacks,
    convertFileSrc: (path: string) => path,
    metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
    plugins: { path: { sep: cfg.sep, delimiter: cfg.delimiter } },
  };
  w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener };
}
