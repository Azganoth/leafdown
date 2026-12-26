import { QRCodeSVG } from "qrcode.react";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type {
  BrowserRequest,
  HostingAccess,
  HostingAccessSummary,
  HostingClient,
  HostingPermissions,
  IssuedGrant,
  PairingAction,
  RememberedDevice,
} from "@/features/storage";
import { useLocalization, type MessageId } from "@/lib/i18n";

import { PreferenceChoice, PreferenceSwitch } from "./preference-controls";

const READ_ONLY: HostingPermissions = {
  read: true,
  write: false,
  moveEntries: false,
  delete: false,
};
const PERMISSIONS = ["read", "write", "moveEntries", "delete"] as const;
const CLIENTS = ["browser", "desktop", "assistant"] as const;
const ACCESS_REFRESH_MS = 5000;
const PAIRING_REFRESH_MS = 1000;

const grantFailure = (error: unknown): MessageId => {
  const kind = error && typeof error === "object" && "kind" in error && error.kind;
  switch (kind) {
    case "invalidGrant":
    case "pairingChanged":
    case "hostChanged":
    case "certificateExpired":
    case "limitReached":
      return `access.${kind}`;
    default:
      return "access.issueFailed";
  }
};

export function HostingAccessPreference({ access }: { access: HostingAccess }) {
  const { t, locale, formatList } = useLocalization();
  const [devices, setDevices] = useState<RememberedDevice[]>([]);
  const [deviceFailure, setDeviceFailure] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [revokeFailed, setRevokeFailed] = useState(false);
  const [summary, setSummary] = useState<HostingAccessSummary | null>(null);
  const [failed, setFailed] = useState(false);
  const [expired, setExpired] = useState(false);
  const requests = useRef({ generation: 0 });

  const refresh = async () => {
    const request = ++requests.current.generation;
    try {
      const [current, remembered] = await Promise.all([
        access.summary(),
        access.devices().catch(() => null),
      ]);
      if (request === requests.current.generation) {
        setDeviceFailure(!remembered);
        if (remembered) setDevices(remembered);
        setSummary(current);
        setExpired(!!current && current.certificateExpiresAt * 1000 <= Date.now());
        setFailed(false);
      }
    } catch {
      if (request === requests.current.generation) {
        setFailed(true);
        setSummary(null);
      }
    }
  };

  const refreshAccess = useEffectEvent(refresh);
  useEffect(() => {
    let disposed = false;
    const pending = requests.current;
    const subscription = access
      .onChanged(() => {
        if (!disposed) void refreshAccess();
      })
      .then((stop) => {
        if (disposed) stop();
        else return stop;
      })
      .catch(() => {
        if (!disposed) setFailed(true);
      });
    const focus = () => void refreshAccess();
    window.addEventListener("focus", focus);
    void subscription.then(() => {
      if (!disposed) void refreshAccess();
    });
    return () => {
      disposed = true;
      pending.generation++;
      window.removeEventListener("focus", focus);
      void subscription.then((stop) => stop?.());
    };
  }, [access]);

  const host = summary?.host;
  const refreshInterval = summary?.pairing ? PAIRING_REFRESH_MS : ACCESS_REFRESH_MS;
  useEffect(() => {
    if (!host || expired) return;
    const timer = window.setInterval(() => void refreshAccess(), refreshInterval);
    return () => window.clearInterval(timer);
  }, [host, expired, refreshInterval]);

  const revokeDevice = async (id: string) => {
    setRevoking(true);
    setRevokeFailed(false);
    try {
      await access.revokeDevice(id);
    } catch {
      setRevokeFailed(true);
    } finally {
      await refresh();
      setRevoking(false);
    }
  };

  if (!summary && !failed && !devices.length && !deviceFailure) return null;
  return (
    <section className="flex flex-col gap-3 border-t pt-4" aria-label={t("access.title")}>
      <div className="flex items-center justify-between gap-3">
        <FieldTitle>{t("access.title")}</FieldTitle>
        <Button variant="outline" size="sm" onClick={() => void refresh()}>
          {t("access.refresh")}
        </Button>
      </div>
      {failed && <p role="alert">{t("access.failed")}</p>}
      {deviceFailure && <p role="alert">{t("access.devicesFailed")}</p>}
      {revokeFailed && <p role="alert">{t("access.revokeDeviceFailed")}</p>}
      {!!devices.length && (
        <div className="grid gap-3">
          <FieldTitle>{t("access.devices")}</FieldTitle>
          <FieldDescription>{t("access.deviceHelp")}</FieldDescription>
          {devices.map((device) => (
            <div key={device.id} className="flex items-center gap-3">
              <div className="min-w-0 flex-1 text-sm break-words">
                <strong>{device.name}</strong>
                <div>{device.folder}</div>
                <code className="block text-xs break-all">{device.origin}</code>
                <code className="text-xs text-muted-foreground select-all">{device.root}</code>
                <FieldDescription>
                  {formatList(
                    PERMISSIONS.filter((key) => device.permissions[key]).map((key) =>
                      t(`access.${key}`),
                    ),
                  )}
                </FieldDescription>
                <FieldDescription>
                  {t("access.expires", {
                    date: new Date(device.expiresAt * 1000).toLocaleString(locale),
                  })}
                </FieldDescription>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={revoking}
                aria-label={t("access.revokeDeviceName", { name: device.name })}
                onClick={() => void revokeDevice(device.id)}
              >
                {t("access.revokeDevice")}
              </Button>
            </div>
          ))}
        </div>
      )}
      {summary && (
        <>
          <FieldDescription>{t("access.description")}</FieldDescription>
          <code className="text-sm break-all select-all">{summary.origin}</code>
          <FieldDescription>
            {t("access.certificateDeadline", {
              date: new Date(summary.certificateExpiresAt * 1000).toLocaleString(locale),
            })}
          </FieldDescription>
          <details className="text-sm">
            <summary className="cursor-pointer">{t("access.fingerprint")}</summary>
            <code className="block py-2 text-xs select-all">{summary.fingerprint}</code>
            <FieldDescription>{t("access.trust")}</FieldDescription>
            <details className="mt-2">
              <summary className="cursor-pointer">{t("access.certificate")}</summary>
              <code className="block py-2 text-xs select-all">{summary.certificate}</code>
            </details>
          </details>
          {expired ? (
            <p role="alert">{t("access.certificateExpired")}</p>
          ) : (
            summary.roots.map((root) => (
              <FolderGrants
                key={summary.host + root.id}
                access={access}
                summary={summary}
                root={root}
                refresh={refresh}
              />
            ))
          )}
        </>
      )}
    </section>
  );
}

interface FolderGrantsProps {
  access: HostingAccess;
  summary: HostingAccessSummary;
  root: HostingAccessSummary["roots"][number];
  refresh: () => Promise<void>;
}

function FolderGrants({ access, summary, root, refresh }: FolderGrantsProps) {
  const { t, formatList, locale } = useLocalization();
  const nameId = useId();
  const [name, setName] = useState("");
  const [client, setClient] = useState<HostingClient>("browser");
  const [permissions, setPermissions] = useState(READ_ONLY);
  const [issued, setIssued] = useState<IssuedGrant | null>(null);
  const [failure, setFailure] = useState<MessageId | null>(null);
  const [busy, setBusy] = useState(false);
  const grants = summary.grants.filter((grant) => grant.request.root === root.id);
  const pairing = summary.pairing?.root === root.id ? summary.pairing : null;
  const visible =
    issued &&
    grants.some((grant) => grant.id === issued.grant.id && grant.pairing === issued.grant.pairing);

  const issue = async () => {
    setBusy(true);
    setFailure(null);
    try {
      const result = await access.grant({
        host: summary.host,
        root: root.id,
        client,
        name: name.trim(),
        permissions,
      });
      setIssued(result);
      setName("");
      setClient("browser");
      setPermissions(READ_ONLY);
    } catch (error) {
      setFailure(grantFailure(error));
    } finally {
      await refresh();
      setBusy(false);
    }
  };

  const updatePairing = async (action: PairingAction) => {
    setBusy(true);
    setFailure(null);
    try {
      await access.updatePairing(summary.host, action);
    } catch (error) {
      setFailure(grantFailure(error));
    } finally {
      await refresh();
      setBusy(false);
    }
  };

  const revoke = async (id: string) => {
    setBusy(true);
    setFailure(null);
    try {
      await access.revoke(id);
      if (issued?.grant.id === id) setIssued(null);
    } catch {
      setFailure("access.revokeFailed");
    } finally {
      await refresh();
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3 border-t pt-3">
      <FieldTitle>{root.name}</FieldTitle>
      <code className="text-xs text-muted-foreground select-all">{root.id}</code>
      {!summary.pairing && (
        <Button
          className="self-start"
          disabled={busy}
          onClick={() => void updatePairing({ kind: "open", root: root.id })}
        >
          {t("access.openPairing")}
        </Button>
      )}
      {pairing && (
        <div className="flex flex-col gap-3 rounded-lg border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <FieldTitle>
              {t("access.listening", {
                time: new Date(pairing.expiresAt * 1000).toLocaleTimeString(locale),
              })}
            </FieldTitle>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void updatePairing({ kind: "close", window: pairing.id })}
            >
              {t("access.closePairing")}
            </Button>
          </div>
          {summary.origin.startsWith("https://127.0.0.1:") ? (
            <FieldDescription>{t("access.localPairing")}</FieldDescription>
          ) : (
            <>
              <QRCodeSVG
                value={summary.origin + "/"}
                size={192}
                marginSize={4}
                className="max-w-full self-center forced-color-adjust-none"
                aria-label={t("access.qr")}
              />
              <FieldDescription>{t("access.scan")}</FieldDescription>
            </>
          )}
          <code className="text-sm break-all select-all">{summary.origin}/</code>
          <FieldDescription>{t("access.compare")}</FieldDescription>
          {pairing.requests.map((request) => (
            <WaitingBrowser
              key={request.id}
              request={request}
              root={root}
              disabled={busy}
              decide={updatePairing}
            />
          ))}
        </div>
      )}
      {grants.map(({ id, request, pairing: awaitingCode, expiresAt, device }) => (
        <div key={id}>
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1 text-sm">
              <strong>{request.name}</strong> ({t(`access.${request.client}`)})
              <FieldDescription>
                {formatList(
                  PERMISSIONS.filter((key) => request.permissions[key]).map((key) =>
                    request.client === "assistant"
                      ? t(key === "read" ? "access.assistantRead" : "access.assistantWrite")
                      : t(`access.${key}`),
                  ),
                )}
              </FieldDescription>
              {awaitingCode && <FieldDescription>{t("access.pending")}</FieldDescription>}
              <FieldDescription>
                {t("access.expires", { date: new Date(expiresAt * 1000).toLocaleString(locale) })}
              </FieldDescription>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              aria-label={t(device ? "access.endSessionName" : "access.revokeName", {
                name: request.name,
              })}
              onClick={() => void revoke(id)}
            >
              {t(device ? "access.endSession" : "access.revoke")}
            </Button>
          </div>
          {request.client === "assistant" && !(visible && issued?.grant.id === id) && (
            <details className="mt-2 text-sm">
              <summary className="cursor-pointer">{t("access.assistantConnection")}</summary>
              <AssistantConnectionDetails
                origin={summary.origin}
                rootId={root.id}
                write={request.permissions.write}
              />
            </details>
          )}
        </div>
      ))}
      {failure && (
        <p role="alert" className="text-sm text-destructive">
          {t(failure)}
        </p>
      )}
      {visible && issued ? (
        <Field>
          {issued.grant.request.client === "assistant" ? (
            <>
              <AssistantConnectionDetails
                origin={summary.origin}
                rootId={root.id}
                write={issued.grant.request.permissions.write}
              />
              <FieldDescription>{t("access.assistantHint")}</FieldDescription>
              <FieldTitle>{t("access.clientId")}</FieldTitle>
              <code tabIndex={0} className="text-sm break-all select-all">
                {issued.grant.id}
              </code>
              <FieldTitle>{t("access.clientSecret")}</FieldTitle>
            </>
          ) : (
            <FieldTitle>{t(issued.grant.pairing ? "access.code" : "access.token")}</FieldTitle>
          )}
          <FieldDescription>{t("access.secret")}</FieldDescription>
          {issued.grant.pairing && <FieldDescription>{t("access.pair")}</FieldDescription>}
          <code tabIndex={0} className="rounded-md bg-muted p-3 text-sm break-all select-all">
            {issued.credential}
          </code>
          <Button variant="outline" onClick={() => setIssued(null)}>
            {t("access.dismiss")}
          </Button>
        </Field>
      ) : (
        <fieldset className="flex min-w-0 flex-col gap-3" disabled={busy}>
          <Field>
            <FieldLabel htmlFor={nameId}>{t("access.name")}</FieldLabel>
            <Input
              id={nameId}
              value={name}
              maxLength={128}
              onChange={(event) => setName(event.currentTarget.value)}
            />
          </Field>
          <PreferenceChoice
            label={t("access.client")}
            value={client}
            onValueChange={(value) => {
              if (value !== client) {
                setClient(value);
                if (client === "assistant" || value === "assistant") setPermissions(READ_ONLY);
              }
            }}
            options={CLIENTS.map((value) => ({ value, label: t(`access.${value}`) }))}
          />
          {client === "assistant" ? (
            <>
              <FieldDescription>{t("access.assistantHint")}</FieldDescription>
              <FieldDescription>{t("assistantSetup.readAccess")}</FieldDescription>
              {root.write ? (
                <PreferenceSwitch
                  checked={permissions.write}
                  label={t("access.assistantWrite")}
                  onCheckedChange={(write) => setPermissions({ ...READ_ONLY, write })}
                />
              ) : (
                <FieldDescription>{t("access.readOnly")}</FieldDescription>
              )}
            </>
          ) : (
            <FolderPermissions root={root} permissions={permissions} onChange={setPermissions} />
          )}
          <Button className="self-start" disabled={!name.trim()} onClick={() => void issue()}>
            {t("access.issue")}
          </Button>
        </fieldset>
      )}
    </div>
  );
}

function AssistantConnectionDetails({
  origin,
  rootId,
  write,
}: {
  origin: string;
  rootId: string;
  write: boolean;
}) {
  const { t } = useLocalization();
  const fields = [
    ["access.endpoint", `${origin}/mcp/${rootId}`],
    ["access.issuer", origin],
    ["access.scope", write ? "read write" : "read"],
  ] as const;
  return (
    <dl className="grid gap-1 text-sm">
      {fields.map(([label, value]) => (
        <div key={label}>
          <dt className="font-medium">{t(label)}</dt>
          <dd>
            <code tabIndex={0} className="wrap-anywhere select-all">
              {value}
            </code>
          </dd>
        </div>
      ))}
    </dl>
  );
}

function FolderPermissions({
  root,
  permissions,
  onChange,
}: {
  root: FolderGrantsProps["root"];
  permissions: HostingPermissions;
  onChange: (permissions: HostingPermissions) => void;
}) {
  const { t } = useLocalization();
  return (
    <>
      <FieldDescription>
        {t(root.write || root.organize ? "access.read" : "access.readOnly")}
      </FieldDescription>
      {PERMISSIONS.filter(
        (key) => key !== "read" && (key === "write" ? root.write : root.organize),
      ).map((key) => (
        <PreferenceSwitch
          key={key}
          checked={permissions[key]}
          label={t(`access.${key}`)}
          onCheckedChange={(value) => onChange({ ...permissions, [key]: value })}
        />
      ))}
    </>
  );
}

function WaitingBrowser({
  request,
  root,
  disabled,
  decide,
}: {
  request: BrowserRequest;
  root: FolderGrantsProps["root"];
  disabled: boolean;
  decide: (action: PairingAction) => Promise<void>;
}) {
  const { t, formatList } = useLocalization();
  const [permissions, setPermissions] = useState(READ_ONLY);
  const { id, comparison, approved } = request;
  const [remember, setRemember] = useState(false);
  const [name, setName] = useState("");
  const nameId = useId();
  return (
    <fieldset disabled={disabled} className="flex min-w-0 flex-col gap-2 border-t pt-2">
      <legend className="font-medium">
        <code className="mr-2 text-lg tracking-wider">{comparison}</code>
        {root.name}
      </legend>
      {approved ? (
        <FieldDescription>
          {t("access.approved", {
            permissions: formatList(
              PERMISSIONS.filter((key) => approved[key]).map((key) => t(`access.${key}`)),
            ),
          })}
        </FieldDescription>
      ) : (
        <FolderPermissions root={root} permissions={permissions} onChange={setPermissions} />
      )}
      {!approved && request.canRemember && (
        <>
          <PreferenceSwitch
            label={t("access.remember")}
            checked={remember}
            onCheckedChange={setRemember}
          />
          {remember && (
            <Field>
              <FieldLabel htmlFor={nameId}>{t("access.deviceName")}</FieldLabel>
              <Input
                id={nameId}
                maxLength={128}
                value={name}
                onChange={(event) => setName(event.currentTarget.value)}
              />
              <FieldDescription>{t("access.rememberHelp")}</FieldDescription>
            </Field>
          )}
        </>
      )}
      <div className="flex flex-wrap gap-2">
        {!approved && (
          <Button
            size="sm"
            disabled={remember && !name.trim()}
            onClick={() =>
              void decide(
                remember
                  ? { kind: "remember", request: id, permissions, name: name.trim() }
                  : { kind: "approve", request: id, permissions },
              )
            }
          >
            {t("access.approve", { comparison })}
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          onClick={() => void decide({ kind: "deny", request: id })}
        >
          {t("access.deny", { comparison })}
        </Button>
      </div>
    </fieldset>
  );
}
