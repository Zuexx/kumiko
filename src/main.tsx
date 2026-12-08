import "./localeInit";
import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource/noto-sans-tc/500.css";
import "@fontsource/noto-sans-tc/700.css";
import "./styles/themes.css";
import "./styles/syntax.css";
import "./styles/app.css";
import "./styles/conflict.css";
import "./styles/merge.css";
import "./styles/actions.css";
import "./styles/tabs.css";
import "./styles/pr.css";
import "./styles/undo.css";
import "./styles/settings.css";
import "./styles/remote.css";
import "./styles/refedit.css";
import "./styles/linecomments.css";
import "./styles/history.css";
import "./styles/newrepo.css";
import "./styles/stash.css";
import "./styles/branches.css";
import "./styles/ignore.css";
import "./styles/organize.css";
import App from "./App";
import { migrateKeys } from "./storage";
import { commands } from "./ipc/bindings";
import { describeUncaught, type Uncaught } from "./uncaught";

const report = (event: Uncaught) => {
  commands.reportFrontendError(describeUncaught(event)).catch(() => {});
};
window.addEventListener("error", report);
window.addEventListener("unhandledrejection", report);

migrateKeys(globalThis.localStorage, "gitlane.", "kumiko.");

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
