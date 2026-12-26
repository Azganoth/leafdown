import { sessionPlatform } from "@/features/storage";

export type { DiagnosticsSummary } from "@/features/storage";

export type DiagnosticsError =
  | { kind: "logDirectoryUnavailable"; message: string }
  | { kind: "createLogDirectoryFailed"; path: string; message: string };

export const getDiagnosticsSummary = () =>
  sessionPlatform.diagnostics?.summary() ?? Promise.reject(new Error("Diagnostics unavailable."));
