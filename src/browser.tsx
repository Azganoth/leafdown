import "@/app.css";
import { StrictMode } from "react";
import ReactDOM from "react-dom/client";

import { BrowserScreen } from "@/components/screens/browser-screen";
import { ConnectedScreen } from "@/components/screens/connected-screen";
import {
  browserFiles,
  browserProvider,
  browserSessions,
  openBrowserExamples,
} from "@/features/browser";
import { installStorage } from "@/features/storage";
import { invariant } from "@/lib/errors";

import { Providers } from "./providers";

installStorage(browserProvider, browserFiles, browserSessions);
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
