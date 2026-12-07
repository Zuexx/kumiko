import type { AppSpec } from "./harness.ts";
import { ROOT } from "./repo.ts";

export interface AppCtx {
  open(...dirs: string[]): Promise<void>;
  prefs(kv: Record<string, string>): Promise<void>;
}

export const app: AppSpec<AppCtx> = {
  name: "kumiko",
  storageLang: "kumiko.lang",
  fakesKey: "kumiko.e2e.fakes",
  tmpRoot: ROOT,
  extend: ({ s }, reload) => ({
    open: async (...dirs) => {
      await s.exec(`localStorage.clear();
        localStorage.setItem("kumiko.lang", "zh");
        localStorage.setItem("kumiko.tabs", JSON.stringify(arguments[0]));
        localStorage.setItem("kumiko.activeTab", JSON.stringify(arguments[0][0]));
        location.reload();`, dirs);
      await reload(".rows");
    },
    prefs: async (kv) => {
      await s.exec(`for (const [k, v] of Object.entries(arguments[0])) localStorage.setItem(k, v);
        location.reload();`, kv);
      await reload(".rows");
    },
  }),
};
