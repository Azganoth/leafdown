import { useState } from "react";

import { Button } from "@/components/ui/button";
import { NativeDisclosure } from "@/components/ui/collapsible";
import { FieldDescription, FieldSet, FieldTitle } from "@/components/ui/field";
import { filePlatform, type SessionPlatform } from "@/features/storage";
import { useLocalization, type MessageId } from "@/lib/i18n";

import { PreferenceChoice, PreferenceSwitch } from "./preference-controls";

type PrepareLocal = NonNullable<SessionPlatform["localAssistantSetup"]>;
type LocalSetup = Awaited<ReturnType<PrepareLocal>> & { folder: string };

const LOCAL_PERMISSIONS = ["create", "update", "organize"] as const;
type LocalPermission = (typeof LOCAL_PERMISSIONS)[number];

export function AssistantSetupPreference({ prepareLocal }: { prepareLocal: PrepareLocal }) {
  const { t } = useLocalization();
  const [transport, setTransport] = useState<"local" | "hosted">("local");

  return (
    <section aria-label={t("assistantSetup.title")} className="flex flex-col gap-3 border-t pt-4">
      <FieldTitle>{t("assistantSetup.title")}</FieldTitle>
      <FieldDescription>{t("assistantSetup.privacy")}</FieldDescription>
      <PreferenceChoice
        label={t("assistantSetup.connection")}
        value={transport}
        onValueChange={setTransport}
        options={[
          { value: "local", label: t("assistantSetup.local") },
          { value: "hosted", label: t("assistantSetup.hosted") },
        ]}
      />
      {transport === "local" ? (
        <LocalAssistantSetup prepareLocal={prepareLocal} />
      ) : (
        <>
          <FieldDescription>{t("assistantSetup.hostedIntro")}</FieldDescription>
          <FieldDescription>{t("assistantSetup.hostedGrant")}</FieldDescription>
          <FieldDescription>{t("assistantSetup.hostedTroubleshooting")}</FieldDescription>
        </>
      )}
      <NativeDisclosure className="text-sm" summary={t("assistantSetup.verify")}>
        <FieldDescription className="mt-2">{t("assistantSetup.verifySteps")}</FieldDescription>
        {transport === "hosted" && (
          <FieldDescription>{t("assistantSetup.verifyHosted")}</FieldDescription>
        )}
      </NativeDisclosure>
    </section>
  );
}

function LocalAssistantSetup({ prepareLocal }: { prepareLocal: PrepareLocal }) {
  const { t } = useLocalization();
  const [setup, setSetup] = useState<LocalSetup | null>(null);
  const [permissions, setPermissions] = useState<LocalPermission[]>([]);
  const [client, setClient] = useState<"vscode" | "claude">("vscode");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<MessageId | null>(null);
  const [copyStatus, setCopyStatus] = useState<"copied" | "copyFailed" | null>(null);

  const chooseFolder = async () => {
    setBusy(true);
    setFailure(null);
    setCopyStatus(null);
    try {
      const folder = await filePlatform.pickPath({
        directory: true,
        title: t("assistantSetup.chooseFolder"),
      });
      if (!folder) return;
      setSetup(null);
      setPermissions([]);
      setSetup({ folder, ...(await prepareLocal(folder)) });
    } catch (error) {
      const invalid =
        error && typeof error === "object" && "kind" in error && error.kind === "invalidFolder";
      setFailure(invalid ? "assistantSetup.invalidFolder" : "assistantSetup.failed");
    } finally {
      setBusy(false);
    }
  };

  const copilotExpansion =
    setup && client === "vscode" && (setup.executable.includes("$") || setup.folder.includes("$"));
  const config =
    setup && !copilotExpansion
      ? JSON.stringify(
          {
            mcpServers: {
              leafdown: {
                ...(client === "vscode" ? { type: "stdio", tools: ["*"] } : {}),
                command: setup.executable,
                args: [
                  "--mcp-stdio",
                  setup.folder,
                  ...LOCAL_PERMISSIONS.filter((permission) => permissions.includes(permission)).map(
                    (permission) => `--${permission}`,
                  ),
                ],
              },
            },
          },
          null,
          2,
        )
      : "";

  const copyConfig = async () => {
    try {
      await navigator.clipboard.writeText(config);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("copyFailed");
    }
  };

  return (
    <>
      <FieldDescription>{t("assistantSetup.localIntro")}</FieldDescription>
      <Button
        variant="outline"
        className="self-start"
        disabled={busy}
        onClick={() => void chooseFolder()}
      >
        {t("assistantSetup.chooseFolder")}
      </Button>
      {failure && (
        <p role="alert" className="text-sm text-destructive">
          {t(failure)}
        </p>
      )}
      {setup && (
        <FieldSet disabled={busy} className="min-w-0 gap-3">
          <FieldTitle>{t("assistantSetup.folder")}</FieldTitle>
          <p className="text-sm wrap-anywhere select-text">{setup.folder}</p>
          <FieldDescription>{t("assistantSetup.readAccess")}</FieldDescription>
          {setup.writable ? (
            LOCAL_PERMISSIONS.map((permission) => (
              <PreferenceSwitch
                key={permission}
                label={t(`assistantSetup.permission.${permission}`)}
                checked={permissions.includes(permission)}
                onCheckedChange={(checked) => {
                  setCopyStatus(null);
                  setPermissions((current) =>
                    checked
                      ? [...current, permission]
                      : current.filter((selected) => selected !== permission),
                  );
                }}
              />
            ))
          ) : (
            <FieldDescription>{t("assistantSetup.readOnlyDrive")}</FieldDescription>
          )}
          <PreferenceChoice
            label={t("assistantSetup.client")}
            value={client}
            onValueChange={(next) => {
              setClient(next);
              setCopyStatus(null);
            }}
            options={[
              { value: "vscode", label: "VS Code (Copilot)" },
              { value: "claude", label: "Claude Desktop" },
            ]}
          />
          <FieldDescription>{t(`assistantSetup.install.${client}`)}</FieldDescription>
          {copilotExpansion ? (
            <FieldDescription>{t("assistantSetup.copilotPath")}</FieldDescription>
          ) : (
            <>
              <pre
                tabIndex={0}
                aria-label={t("assistantSetup.config")}
                className="overflow-auto rounded-md bg-muted p-3 text-xs wrap-anywhere whitespace-pre-wrap select-text"
              >
                {config}
              </pre>
              <Button variant="outline" className="self-start" onClick={() => void copyConfig()}>
                {t("assistantSetup.copy")}
              </Button>
              <div role="status" className="text-sm empty:hidden">
                {copyStatus && t(`assistantSetup.${copyStatus}`)}
              </div>
            </>
          )}
          <FieldDescription>{t("assistantSetup.remove")}</FieldDescription>
        </FieldSet>
      )}
    </>
  );
}
