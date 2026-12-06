export const WRY_DEFAULT_BROWSER_ARGS = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";
const DEVTOOLS_PORT_FOR_MSEDGEDRIVER = "--remote-debugging-port=0";

interface WindowConfig { additionalBrowserArgs?: string; [key: string]: unknown }
interface BaseConfig { app: { windows: WindowConfig[] } }

export function e2eTauriConfig<T extends object>(base: BaseConfig, e2eOnly: T) {
  const windows = base.app.windows.map((w) => ({
    ...w,
    additionalBrowserArgs: `${w.additionalBrowserArgs ?? WRY_DEFAULT_BROWSER_ARGS} ${DEVTOOLS_PORT_FOR_MSEDGEDRIVER}`,
  }));
  return { ...e2eOnly, app: { windows } };
}
