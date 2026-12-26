import "@/app.css";
import "./browser.css";
import { StrictMode } from "react";
import ReactDOM from "react-dom/client";

import { BrowserScreen } from "@/components/screens/browser-screen";
import { ConnectedScreen } from "@/components/screens/connected-screen";
import {
  browserFiles,
  browserProvider,
  browserSessions,
  openBrowserExamples,
  trackBrowserViewport,
} from "@/features/browser";
import { installStorage } from "@/features/storage";
import { invariant } from "@/lib/errors";

import { Providers } from "./providers";

installStorage(browserProvider, browserFiles, browserSessions);
trackBrowserViewport();
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).catch(() => {
    // Storage and service workers can be disabled independently of online editing.
  });
}
const examples = document.querySelector('meta[name="leafdown-hosted"]')
  ? null
  : await openBrowserExamples();

const blockFileDrop = (event: DragEvent) => {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  event.stopPropagation();
};
window.addEventListener("dragover", blockFileDrop, true);
window.addEventListener("drop", blockFileDrop, true);

const root = document.getElementById("root");
invariant(root, "Root element is missing.");
ReactDOM.createRoot(root).render(
  <StrictMode>
    <Providers>{examples ? <BrowserScreen {...examples} /> : <ConnectedScreen />}</Providers>
  </StrictMode>,
);
