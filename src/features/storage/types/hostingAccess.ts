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
  device?: string | null;
  request: GrantRequest;
  pairing: boolean;
  expiresAt: number;
}

export type PairingAction =
  | { kind: "open"; root: string }
  | { kind: "close"; window: string }
  | { kind: "approve"; request: string; permissions: HostingPermissions }
  | { kind: "remember"; request: string; permissions: HostingPermissions; name: string }
  | { kind: "deny"; request: string };

export interface BrowserRequest {
  canRemember?: boolean;
  name?: string;
  id: string;
  comparison: string;
  approved: HostingPermissions | null;
}

export interface HostingAccessSummary {
  host: string;
  easyConfiguration: string | null;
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

export interface RememberedDevice {
  id: string;
  name: string;
  origin: string;
  easyConfiguration: string | null;
  root: string;
  folder: string;
  permissions: HostingPermissions;
  expiresAt: number;
}

export interface HostingAccess {
  devices(): Promise<RememberedDevice[]>;
  revokeDevice(id: string): Promise<void>;
  summary(): Promise<HostingAccessSummary | null>;
  updatePairing(host: string, action: PairingAction): Promise<void>;
  grant(request: GrantRequest): Promise<IssuedGrant>;
  revoke(id: string): Promise<void>;
  onChanged(listener: () => void): Promise<() => void>;
}
