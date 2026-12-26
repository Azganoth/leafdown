export type HostingClient = "browser" | "desktop" | "assistant";

export interface HostingPermissions {
  read: boolean;
  write: boolean;
  moveEntries: boolean;
  delete: boolean;
}

export interface GrantRequest {
  host: string;
  root: string;
  name: string;
  client: HostingClient;
  permissions: HostingPermissions;
}

export interface HostingGrant {
  id: string;
  request: GrantRequest;
  pairing: boolean;
  expiresAt: number;
}

export type PairingAction =
  | { kind: "open"; root: string }
  | { kind: "close"; window: string }
  | { kind: "approve"; request: string; permissions: HostingPermissions }
  | { kind: "deny"; request: string };

export interface BrowserRequest {
  id: string;
  comparison: string;
  approved: HostingPermissions | null;
}

export interface HostingAccessSummary {
  host: string;
  origin: string;
  fingerprint: string;
  certificate: string;
  certificateExpiresAt: number;
  roots: { id: string; name: string; write: boolean; organize: boolean }[];
  grants: HostingGrant[];
  pairing: { id: string; root: string; expiresAt: number; requests: BrowserRequest[] } | null;
}

export interface IssuedGrant {
  grant: HostingGrant;
  credential: string;
}

export interface HostingAccess {
  summary(): Promise<HostingAccessSummary | null>;
  updatePairing(host: string, action: PairingAction): Promise<void>;
  grant(request: GrantRequest): Promise<IssuedGrant>;
  revoke(id: string): Promise<void>;
  onChanged(listener: () => void): Promise<() => void>;
}
