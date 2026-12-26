export interface ConnectedRequest {
  kind: "documents" | "directories" | "assets" | "remote-images" | "session";
  method: "GET" | "PUT" | "POST" | "DELETE";
  path: string;
  destination?: string;
  revision?: string;
  operation?: string;
  assets?: string;
  body?: Uint8Array<ArrayBuffer>;
}

export interface ConnectedResponse {
  status: number;
  replayed?: boolean;
  revision: string | null;
  paired: boolean;
  body: Uint8Array<ArrayBuffer>;
}

export interface ConnectedTransport {
  origin: string;
  request(request: ConnectedRequest): Promise<ConnectedResponse>;
  disconnect(): Promise<void>;
}

export interface ConnectionInput {
  token: string;
  url: string;
  certificate?: string;
}

export interface DesktopConnection {
  connect(input: ConnectionInput): Promise<ConnectedTransport>;
  onClose(handler: () => Promise<boolean>): Promise<() => void>;
}
