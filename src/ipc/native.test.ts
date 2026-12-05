import { beforeEach, describe, expect, it, vi } from "vitest";

const dialog = vi.hoisted(() => ({ open: vi.fn() }));
const event = vi.hoisted(() => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => dialog);
vi.mock("@tauri-apps/api/event", () => event);

const { pickFolder } = await import("./native");
const { onEvent } = await import("./events");

beforeEach(() => vi.clearAllMocks());

describe("pickFolder", () => {
  it("asks for a directory and returns the chosen path", async () => {
    dialog.open.mockResolvedValue("/tmp/repo");
    expect(await pickFolder({ title: "t", defaultPath: "/tmp" })).toBe("/tmp/repo");
    expect(dialog.open).toHaveBeenCalledWith({ directory: true, title: "t", defaultPath: "/tmp" });
  });

  it("returns null when the dialog is cancelled", async () => {
    dialog.open.mockResolvedValue(null);
    expect(await pickFolder({ title: "t" })).toBeNull();
  });
});

describe("onEvent", () => {
  it("hands the callback only the payload of the named event", async () => {
    const unlisten = vi.fn();
    event.listen.mockImplementation(async (_name: string, handler: (e: { payload: unknown }) => void) => {
      handler({ payload: { job: "j", phase: "receiving", percent: 40 } });
      return unlisten;
    });
    const seen: unknown[] = [];
    const off = await onEvent("clone-progress", (p) => seen.push(p));
    expect(event.listen).toHaveBeenCalledWith("clone-progress", expect.any(Function));
    expect(seen).toEqual([{ job: "j", phase: "receiving", percent: 40 }]);
    off();
    expect(unlisten).toHaveBeenCalled();
  });
});
