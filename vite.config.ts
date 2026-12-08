import { configDefaults, defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import process from "node:process";
const host = process.env.TAURI_DEV_HOST;

const DOM_TESTS = "**/*.dom.test.ts";

export default defineConfig(() => ({
  plugins: [react()],
  clearScreen: false,
  build: {
    assetsInlineLimit: 0,
  },
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
  test: {
    projects: [
      { extends: true, test: { name: "node", exclude: [...configDefaults.exclude, DOM_TESTS] } },
      { extends: true, test: { name: "dom", environment: "jsdom", include: [DOM_TESTS] } },
    ],
  },
}));
