import { useEffect, useEffectEvent, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Field, FieldContent, FieldDescription, FieldSet, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  filePlatform,
  type EasyProblem,
  type Hosting,
  type HostingSettings,
  type HostingStatus,
} from "@/features/storage";
import { useLocalization, type MessageId } from "@/lib/i18n";
import { getPathIdentityKey, isSamePath } from "@/lib/path";

import { EasyHosting, RecoveryWarning, easyFailure } from "./easy-hosting";
import { PreferenceChoice, PreferenceSwitch } from "./preference-controls";

const failureMessage = (error: unknown): MessageId => {
  const kind = typeof error === "object" && error && "kind" in error ? error.kind : null;
  if (kind === "easy" && error && typeof error === "object" && "reason" in error) {
    return easyFailure(error.reason);
  }
  switch (kind) {
    case "invalidRoot":
    case "tray":
    case "transport":
    case "listener":
    case "alreadyRunning":
      return `hosting.${kind}`;
    default:
      return "hosting.failed";
  }
};

type Mode = "easy" | "manual";
interface ManualAddress {
  hostname: string;
  address: string;
  port: string;
}

export function HostingPreference({ hosting }: { hosting: Hosting }) {
  const { t } = useLocalization();
  const [status, setStatus] = useState<HostingStatus | null>();
  const [folder, setFolder] = useState<string | null>(null);
  const [remote, setRemote] = useState(false);
  const [mode, setMode] = useState<Mode>("easy");
  const [manual, setManual] = useState<ManualAddress>({ hostname: "", address: "", port: "8443" });
  const [write, setWrite] = useState(false);
  const [organize, setOrganize] = useState(false);
  const [progress, setProgress] = useState<MessageId | null>(null);
  const [failure, setFailure] = useState<MessageId | null>(null);
  const [problem, setProblem] = useState<EasyProblem | null>(null);
  const [revision, setRevision] = useState(0);
  const observed = useRef<{ generation: number; last?: HostingStatus }>({ generation: 0 });
  const busy = !!progress;

  const update = (current: HostingStatus | null) => {
    const previous = observed.current.last;
    observed.current.generation++;
    if (current) {
      observed.current.last = current;
      setProblem((value) => (value?.host === current.host ? value : null));
      setFolder(null);
      setRemote(false);
      setWrite(false);
      setOrganize(false);
    } else if (previous?.easyConfiguration && status) {
      setFolder(previous.folder);
      setRemote(true);
      setMode("easy");
    }
    setStatus(current);
    setRevision((value) => value + 1);
  };
  const receive = useEffectEvent(update);
  useEffect(() => {
    let disposed = false;
    const state = observed.current;
    const failed = () => {
      if (!disposed) setFailure("hosting.statusFailed");
    };
    const refresh = async () => {
      const request = ++state.generation;
      try {
        const current = await hosting.status();
        if (!disposed && state.generation === request) receive(current);
      } catch {
        if (state.generation === request) failed();
      }
    };
    const subscriptions = [
      hosting.onChanged(() => {
        if (!disposed) void refresh();
      }),
      hosting.onEasyProblem((event) => {
        if (
          !disposed &&
          event.host === state.last?.host &&
          event.easyConfiguration === state.last.easyConfiguration
        ) {
          setProblem(event.reason.kind === "dns" ? null : event);
          void refresh();
        }
      }),
    ].map((subscription) => subscription.catch(failed));
    void Promise.all(subscriptions).then(() => {
      if (!disposed) void refresh();
    });
    return () => {
      disposed = true;
      for (const subscription of subscriptions)
        void subscription.then((unsubscribe) => unsubscribe?.());
    };
  }, [hosting]);

  const clear = () => {
    setFailure(null);
    setProblem(null);
  };
  const run = async (action: () => Promise<void>, message: MessageId = "hosting.working") => {
    setProgress(message);
    clear();
    try {
      await action();
    } catch (error) {
      setFailure(failureMessage(error));
      const current = await hosting.status().catch(() => undefined);
      if (current !== undefined) update(current);
    } finally {
      setProgress(null);
    }
  };

  const pickFolder = async () => {
    const chosen = await filePlatform.pickPath({ directory: true, title: t("hosting.pick") });
    if (chosen && (!folder || !isSamePath(chosen, folder))) {
      setFolder(chosen);
      setWrite(false);
      setOrganize(false);
    }
  };

  const start = (connection: Pick<HostingSettings, "remote" | "easyConfiguration"> = {}) => {
    if (!folder) return;
    void run(async () => {
      update(
        await hosting.start({
          folder,
          ...connection,
          write,
          organize,
          openLabel: t("hosting.open"),
          stopLabel: t("hosting.stop"),
          quitLabel: t("hosting.quit"),
        }),
      );
    }, "hosting.starting");
  };

  const stop = async () => {
    await hosting.stop();
    update(null);
  };

  return (
    <Field>
      {hosting.openConnection && (
        <FieldContent>
          <FieldTitle>{t("connected.title")}</FieldTitle>
          <FieldDescription>{t("connected.description")}</FieldDescription>
          <Button
            variant="outline"
            disabled={busy}
            className="self-start"
            onClick={() => void run(async () => hosting.openConnection?.())}
          >
            {t("connected.open")}
          </Button>
        </FieldContent>
      )}
      <FieldContent>
        <FieldTitle>{t("hosting.title")}</FieldTitle>
        <FieldDescription>{status ? t("hosting.active") : t("hosting.off")}</FieldDescription>
      </FieldContent>
      {status ? (
        <>
          <div className="grid gap-1 text-sm wrap-anywhere">
            <span className="select-text">{status.folder}</span>
            {!status.write && !status.organize && <span>{t("hosting.readOnly")}</span>}
            {status.write && <span>{t("hosting.write")}</span>}
            {status.organize && <span>{t("hosting.organize")}</span>}
          </div>
          <dl className="grid gap-1 text-xs wrap-anywhere">
            <dt className="text-muted-foreground">{t("hosting.url")}</dt>
            <dd className="font-mono select-text">{status.url}</dd>
            <dt className="text-muted-foreground">{t("hosting.pin")}</dt>
            <dd className="font-mono select-text">{status.certificateSha256}</dd>
          </dl>

          {status.easyConfiguration && (
            <EasyHosting
              key={status.host}
              hosting={hosting}
              folder={status.folder}
              running={status.easyConfiguration}
              problem={problem}
              clear={clear}
              revision={revision}
              busy={busy}
              run={run}
            />
          )}
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => void run(stop)}>
              {t("hosting.stop")}
            </Button>
          </div>
        </>
      ) : status === null ? (
        <FieldSet disabled={busy} className="grid min-w-0 gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" disabled={busy} onClick={() => void run(pickFolder)}>
              {t("hosting.pick")}
            </Button>
            {folder && <span className="min-w-0 text-sm wrap-anywhere select-text">{folder}</span>}
          </div>
          {folder && (
            <>
              <PreferenceSwitch
                label={t("hosting.write")}
                checked={write}
                onCheckedChange={setWrite}
              />
              <PreferenceSwitch
                label={t("hosting.organize")}
                description={t("hosting.warning")}
                checked={organize}
                onCheckedChange={setOrganize}
              />
              <PreferenceSwitch
                label={t("hosting.remote")}
                checked={remote}
                onCheckedChange={(value) => {
                  clear();
                  setRemote(value);
                }}
              />
              {remote ? (
                <>
                  <PreferenceChoice<Mode>
                    label={t("hosting.setup")}
                    value={mode}
                    options={[
                      { value: "easy", label: t("easy.title") },
                      { value: "manual", label: t("hosting.manual") },
                    ]}
                    onValueChange={(value) => {
                      clear();
                      setMode(value);
                    }}
                  />
                  {mode === "easy" && (
                    <EasyHosting
                      key={getPathIdentityKey(folder)}
                      problem={problem}
                      clear={clear}
                      hosting={hosting}
                      folder={folder}
                      revision={revision}
                      busy={busy}
                      run={run}
                      start={(easyConfiguration) => start({ easyConfiguration })}
                    />
                  )}
                </>
              ) : (
                <Button className="justify-self-start" disabled={busy} onClick={() => start()}>
                  {t("hosting.start")}
                </Button>
              )}
              <ManualSetup
                visible={remote && mode === "manual"}
                values={manual}
                update={setManual}
                busy={busy}
                run={run}
                start={(settings) => start({ remote: settings })}
              />
            </>
          )}
        </FieldSet>
      ) : null}
      {progress && (
        <p role="status" className="text-sm">
          {t(progress)}
        </p>
      )}
      {failure && (
        <p role="alert" className="text-sm text-destructive">
          {t(failure)}
        </p>
      )}
    </Field>
  );
}

interface ManualSetupProps {
  visible: boolean;
  values: ManualAddress;
  update: (settings: ManualAddress) => void;
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
  start: (settings: NonNullable<HostingSettings["remote"]>) => void;
}

function ManualSetup({ visible, values, update, busy, run, start }: ManualSetupProps) {
  const { t } = useLocalization();
  const { hostname, address, port } = values;
  const [chain, setChain] = useState("");
  const [key, setKey] = useState("");
  if (!visible) return null;

  return (
    <>
      <FieldSet disabled={busy} className="grid min-w-0 gap-3 rounded-lg border p-3 text-sm">
        <FieldDescription>{t("hosting.remoteHelp")}</FieldDescription>
        <Label className="block leading-normal font-normal">
          {t("hosting.hostname")}
          <Input
            placeholder="books.example.org"
            value={hostname}
            onChange={(event) => update({ ...values, hostname: event.currentTarget.value })}
          />
        </Label>
        <div className="flex gap-3">
          <Label className="block flex-1 leading-normal font-normal">
            {t("hosting.address")}
            <Input
              placeholder="192.168.1.10"
              value={address}
              onChange={(event) => update({ ...values, address: event.currentTarget.value })}
            />
          </Label>
          <Label className="block w-24 leading-normal font-normal">
            {t("hosting.port")}
            <Input
              type="number"
              min={1}
              max={65535}
              value={port}
              onChange={(event) => update({ ...values, port: event.currentTarget.value })}
            />
          </Label>
        </div>
        {(["chain", "key"] as const).map((kind) => (
          <div key={kind} className="grid gap-1">
            <Button
              variant="outline"
              onClick={() =>
                void run(async () => {
                  const file = await filePlatform.pickPath({
                    directory: false,
                    title: t(`hosting.${kind}`),
                  });
                  if (file) (kind === "chain" ? setChain : setKey)(file);
                })
              }
            >
              {t(`hosting.${kind}`)}
            </Button>
            <span className="text-xs break-all">{kind === "chain" ? chain : key}</span>
          </div>
        ))}
      </FieldSet>
      <RecoveryWarning />
      <Button
        className="justify-self-start"
        disabled={
          busy ||
          !address.trim() ||
          !hostname.trim() ||
          !key ||
          !chain ||
          !Number.isInteger(Number(port)) ||
          Number(port) < 1 ||
          Number(port) > 65535
        }
        onClick={() =>
          start({
            hostname: hostname.trim(),
            address: address.trim(),
            port: Number(port),
            chain,
            key,
          })
        }
      >
        {t("hosting.start")}
      </Button>
    </>
  );
}
