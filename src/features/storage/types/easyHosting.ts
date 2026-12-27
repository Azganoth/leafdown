export interface EasyError {
  kind:
    | "consentRequired"
    | "interrupted"
    | "configurationChanged"
    | "invalidAddress"
    | "addressChanged"
    | "disconnected"
    | "dns"
    | "helper"
    | "provider"
    | "storage"
    | "registration"
    | "certificate"
    | "busy";
}

export interface EasyProblem {
  host: string;
  easyConfiguration: string;
  reason: EasyError;
}

export interface EasyEndpoint {
  adapter: string;
  address: string;
  port: number;
}

export interface EasyAdapter {
  id: string;
  name: string;
  address: string;
  suggestedPort: number | null;
}

export interface EasyConfiguration {
  id: string;
  hostname: string;
  endpoint: EasyEndpoint;
  expiresAt: number;
  retryAfter: number;
  warning: EasyError | null;
}

export interface EasyOverview {
  adapters: EasyAdapter[];
  active: EasyConfiguration | null;
  inactive: EasyConfiguration[];
  networkError: EasyError | null;
  restartError: EasyError | null;
  restartRequired: boolean;
}

export type EasyAction =
  | { kind: "inspect" }
  | {
      kind: "prepare";
      folder: string;
      endpoint: EasyEndpoint;
      replace: string | null;
      publishAddress: true;
      acceptTerms: true;
    }
  | { kind: "retire"; configuration: string; confirm: true };
