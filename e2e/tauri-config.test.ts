import { describe, expect, it } from "vitest";
import { WRY_DEFAULT_BROWSER_ARGS, e2eTauriConfig } from "./tauri-config.ts";

const e2eOnly = { identifier: "dev.zuexx.kumiko.e2e", productName: "Kumiko E2E" };

describe("e2eTauriConfig", () => {
  it("opens the devtools port on every window because wry's browser args replace the ones msedgedriver puts in the environment", () => {
    const base = { app: { windows: [{ title: "Kumiko", width: 1440 }, { title: "Other" }] } };
    const config = e2eTauriConfig(base, e2eOnly);
    expect(config.app.windows).toEqual([
      { title: "Kumiko", width: 1440, additionalBrowserArgs: `${WRY_DEFAULT_BROWSER_ARGS} --remote-debugging-port=0` },
      { title: "Other", additionalBrowserArgs: `${WRY_DEFAULT_BROWSER_ARGS} --remote-debugging-port=0` },
    ]);
  });

  it("keeps browser args a window already sets", () => {
    const base = { app: { windows: [{ title: "Kumiko", additionalBrowserArgs: "--foo" }] } };
    expect(e2eTauriConfig(base, e2eOnly).app.windows[0].additionalBrowserArgs).toBe("--foo --remote-debugging-port=0");
  });

  it("keeps the e2e identifier so the test app never touches the real app's data", () => {
    const config = e2eTauriConfig({ app: { windows: [] } }, e2eOnly);
    expect(config.identifier).toBe("dev.zuexx.kumiko.e2e");
    expect(config.productName).toBe("Kumiko E2E");
  });
});
