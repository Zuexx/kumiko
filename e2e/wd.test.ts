import { describe, expect, it } from "vitest";
import { Session } from "./wd.ts";

type Move = { type: string; origin?: unknown; x?: number; y?: number };

class RecordingSession extends Session {
  moves: Move[] = [];
  constructor() { super("http://wd", "s"); }
  override async cmd<T>(_method: string, path: string, body?: unknown): Promise<T> {
    const b = body as { script?: string; args?: unknown[]; actions?: { actions: Move[] }[] } | undefined;
    if (path === "/execute/sync" && b?.script?.includes("getBoundingClientRect")) {
      return [{ x: 100, y: 300 }, { x: 100, y: 100 }] as T;
    }
    if (path === "/execute/sync") return { "element-6066-11e4-a52e-4f735466cecf": String(b?.args?.[0]) } as T;
    if (path === "/actions" && b?.actions) this.moves.push(...b.actions[0].actions);
    return undefined as T;
  }
}

describe("Session.drag", () => {
  it("releases where the target was before the drag started, because reordering moves the target element mid-drag", async () => {
    const s = new RecordingSession();
    await s.drag(".tab:nth-child(3)", ".tab:nth-child(1)");
    const moves = s.moves.filter((m) => m.type === "pointerMove");
    expect(moves.every((m) => m.origin === "viewport")).toBe(true);
    expect(moves.at(-1)).toMatchObject({ x: 100, y: 100 });
    expect(moves[0]).toMatchObject({ x: 100, y: 300 });
  });
});
