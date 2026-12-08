import { beforeEach, describe, expect, it, vi } from "vitest";

const dialog = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => dialog);

const { pickFolder } = await import("./native");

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
