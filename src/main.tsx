import { StrictMode } from "react";
import ReactDOM from "react-dom/client";

import { ConnectedScreen } from "@/components/screens/connected-screen";
import {
  desktopConnection,
  desktopFiles,
  desktopProvider,
  desktopSessions,
} from "@/features/desktop";
import { installStorage } from "@/features/storage";

import { App } from "./app";
import { installUnexpectedErrorDiagnostics } from "./features/diagnostics";
import { suppressBrowserMenu } from "./lib/contextMenu";
import { installUnexpectedErrorHandlers, invariant } from "./lib/errors";
import { Providers } from "./providers";

installStorage(desktopProvider, desktopFiles, desktopSessions);
if (import.meta.env.MODE === "desktop-e2e") {
  await import("@wdio/tauri-plugin");
}

const cleanupUnexpectedErrorHandlers = installUnexpectedErrorHandlers();
const cleanupUnexpectedErrorDiagnostics = installUnexpectedErrorDiagnostics();

document.addEventListener("contextmenu", suppressBrowserMenu);

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    document.removeEventListener("contextmenu", suppressBrowserMenu);
    cleanupUnexpectedErrorHandlers();
    cleanupUnexpectedErrorDiagnostics();
  });
}

const rootElement = document.getElementById("root");
invariant(rootElement, "Root element is missing.");

ReactDOM.createRoot(rootElement).render(
  <StrictMode>
    <Providers>
      {desktopSessions.windowLabel().startsWith("connected-") ? (
        <ConnectedScreen desktop={desktopConnection} />
      ) : (
        <App />
      )}
    </Providers>
  </StrictMode>,
);
