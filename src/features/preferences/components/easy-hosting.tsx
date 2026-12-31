import { useEffect, useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { NativeDisclosure } from "@/components/ui/collapsible";
import { Field, FieldDescription, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  filePlatform,
  type EasyAction,
  type EasyAdapter,
  type EasyConfiguration,
  type EasyOverview,
  type EasyProblem,
  type Hosting,
} from "@/features/storage";
import { useLocalization, type MessageId } from "@/lib/i18n";

import { PreferenceSwitch } from "./preference-controls";

const TERMS = [
  ["easy.issuer", "https://letsencrypt.org/repository/"],
  ["easy.terms", "https://lancert.dev/terms"],
  ["easy.privacy", "https://lancert.dev/privacy"],
] as const;

export const easyFailure = (error: unknown): MessageId => {
  const kind = error && typeof error === "object" && "kind" in error && error.kind;
  switch (kind) {
    case "consentRequired":
    case "interrupted":
    case "configurationChanged":
    case "invalidAddress":
    case "addressChanged":
    case "disconnected":
    case "dns":
    case "helper":
    case "provider":
    case "storage":
    case "registration":
    case "certificate":
    case "busy":
      return `easy.${kind}`;
    default:
      return "hosting.failed";
  }
};

export function RecoveryWarning() {
  const { t } = useLocalization();
  return (
    <div className="grid gap-1 rounded-md bg-muted p-3 text-sm">
      <strong>{t("easy.recover")}</strong>
      <p>{t("easy.drafts")}</p>
      <p>{t("easy.offline")}</p>
    </div>
  );
}

interface EasyHostingProps {
  hosting: Hosting;
  folder: string;
  running?: string;
  problem: EasyProblem | null;
  revision: number;
  clear: () => void;
  busy: boolean;
  run: (action: () => Promise<void>, progress: MessageId) => Promise<void>;
  start?: (configuration: string) => void;
}

type Change = Exclude<EasyAction, { kind: "inspect" }>;

export function EasyHosting({
  hosting,
  folder,
  running,
  problem,
  revision,
  clear,
  busy,
  run,
  start,
}: EasyHostingProps) {
  const { t, locale } = useLocalization();
  const [overview, setOverview] = useState<EasyOverview>();
  const [failure, setFailure] = useState<MessageId>();
  const [retry, setRetry] = useState(0);
  const [changing, setChanging] = useState(false);

  useEffect(() => {
    if (changing) return;
    let disposed = false;
    void hosting
      .easy({ kind: "inspect" })
      .then((value) => {
        if (!disposed) {
          setOverview(value);
          setFailure(undefined);
        }
      })
      .catch((error: unknown) => {
        if (!disposed) {
          setOverview(undefined);
          setFailure(easyFailure(error));
        }
      });
    return () => {
      disposed = true;
    };
  }, [hosting, revision, retry, changing]);

  const change = (action: Change) => {
    setChanging(true);
    void run(
      async () => {
        try {
          setOverview(await hosting.easy(action));
        } catch (reason) {
          throw { kind: "easy", reason };
        } finally {
          setChanging(false);
        }
      },
      action.kind === "prepare" ? "easy.preparing" : "easy.retiring",
    );
  };
  const active = overview?.active;
  const network = overview?.networkError;
  const background = problem?.easyConfiguration === active?.id ? problem?.reason : undefined;
  return (
    <section
      className="grid min-w-0 gap-3 rounded-lg border p-3 text-sm wrap-anywhere"
      aria-label={t("easy.title")}
    >
      {!overview && !failure && <p role="status">{t("easy.checking")}</p>}
      {failure && <p role="alert">{t(failure)}</p>}
      {overview && (
        <>
          {active && (
            <div className="grid gap-1">
              <FieldTitle>{t("easy.saved")}</FieldTitle>
              <code className="select-all">
                https://{active.hostname}
                {active.endpoint.port === 443 ? "" : `:${active.endpoint.port}`}
              </code>
              <FieldDescription>
                {t("easy.assigned", {
                  address: active.endpoint.address,
                  date: new Date(active.expiresAt * 1000).toLocaleString(locale),
                })}
              </FieldDescription>
              {active.warning && (
                <div role="alert">
                  <p>
                    {t("easy.renewal", {
                      date: new Date(active.retryAfter * 1000).toLocaleString(locale),
                    })}
                  </p>
                  <p>{t(easyFailure(active.warning))}</p>
                </div>
              )}
            </div>
          )}
          {network && <p role="alert">{t(easyFailure(network))}</p>}
          {background &&
            ![network, active?.warning, overview.restartError].some(
              (error) => error?.kind === background.kind,
            ) && <p role="alert">{t(easyFailure(background))}</p>}
          {running ? (
            <>
              {overview.restartError && (
                <div role="alert">
                  <p>{t("easy.wait")}</p>
                  {!network && <p>{t(easyFailure(overview.restartError))}</p>}
                </div>
              )}
              {overview.restartRequired && running === active?.id && (
                <p role="status">{t("easy.restart")}</p>
              )}
              {!network && <p>{t("easy.connect")}</p>}
              <FieldDescription>{t("easy.return")}</FieldDescription>
              <NativeDisclosure summary={t("easy.unreachable")}>
                <p className="mt-2">{t("easy.troubleshoot")}</p>
              </NativeDisclosure>
            </>
          ) : (
            <>
              <Setup
                key={active?.id ?? "new"}
                active={active}
                adapters={overview.adapters}
                folder={folder}
                disabled={busy}
                blocked={!!network}
                change={change}
                start={start}
              />
              {!!overview.inactive.length && (
                <div className="grid gap-2 border-t pt-3">
                  <FieldTitle>{t("easy.inactive")}</FieldTitle>
                  {overview.inactive.map((item) => (
                    <Retirement key={item.id} item={item} change={change} disabled={busy} />
                  ))}
                </div>
              )}
            </>
          )}
        </>
      )}
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        className="justify-self-start"
        onClick={() => {
          clear();
          setRetry(retry + 1);
        }}
      >
        {t("easy.retry")}
      </Button>
    </section>
  );
}

interface SetupProps {
  folder: string;
  active?: EasyConfiguration | null;
  adapters: EasyAdapter[];
  disabled: boolean;
  blocked: boolean;
  start?: (configuration: string) => void;
  change: (action: Change) => void;
}

const adapterKey = (adapter: EasyAdapter) => adapter.id + "/" + adapter.address;

function Setup({ folder, active, adapters, disabled, blocked, change, start }: SetupProps) {
  const { t } = useLocalization();
  const networkOptions = adapters.map((adapter) => ({
    value: adapterKey(adapter),
    label: `${adapter.name} (${adapter.address})`,
  }));
  const networkId = useId();
  const portId = useId();
  const [replacing, setReplacing] = useState(false);
  const [selection, setSelection] = useState<string>();
  const [port, setPort] = useState<string>();
  const [review, setReview] = useState(false);
  const suggested =
    adapters.find((adapter) => adapter.id === active?.endpoint.adapter) ??
    adapters.find((adapter) => adapter.suggestedPort) ??
    adapters[0];
  const selected = selection
    ? adapters.find((adapter) => adapterKey(adapter) === selection)
    : suggested;
  const value = port ?? String(active?.endpoint.port ?? selected?.suggestedPort ?? "");
  const valid = Number.isInteger(Number(value)) && Number(value) > 0 && Number(value) <= 65535;
  if (active && !replacing)
    return (
      <>
        <FieldDescription>{t("easy.ready")}</FieldDescription>
        <FieldDescription>{t("easy.moving")}</FieldDescription>
        <div className="flex flex-wrap gap-2">
          <Button disabled={disabled || blocked} onClick={() => start?.(active.id)}>
            {t("hosting.start")}
          </Button>
          <Button disabled={disabled} variant="outline" onClick={() => setReplacing(true)}>
            {t("easy.replace")}
          </Button>
        </div>
      </>
    );
  return (
    <>
      {active && (
        <>
          <p>{t("easy.replacing")}</p>
          <RecoveryWarning />
        </>
      )}
      <FieldDescription>{t("easy.intro")}</FieldDescription>
      {adapters.length ? (
        <>
          <Field className="min-w-0 gap-1">
            <FieldLabel htmlFor={networkId}>{t("easy.network")}</FieldLabel>
            <Select
              items={networkOptions}
              value={selected ? adapterKey(selected) : null}
              onValueChange={(adapterValue) => {
                if (adapterValue === null) return;
                setSelection(adapterValue);
                setReview(false);
              }}
            >
              <SelectTrigger id={networkId} className="w-full min-w-0 bg-background">
                <SelectValue placeholder={t("easy.select")} className="min-w-0 truncate" />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false} align="start">
                <SelectGroup>
                  {networkOptions.map(({ value: adapterValue, label }) => (
                    <SelectItem key={adapterValue} value={adapterValue}>
                      <span className="wrap-anywhere whitespace-normal">{label}</span>
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <Field className="items-start gap-1">
            <FieldLabel htmlFor={portId}>{t("hosting.port")}</FieldLabel>
            <Input
              id={portId}
              className="max-w-28"
              type="number"
              min={1}
              max={65535}
              value={value}
              onChange={(event) => {
                setPort(event.currentTarget.value);
                setReview(false);
              }}
            />
          </Field>
          {!valid && <p role="alert">{t("easy.port")}</p>}
          <FieldDescription>{t("easy.stable")}</FieldDescription>
          {review && selected && valid ? (
            <Consent
              key={adapterKey(selected) + ":" + value}
              address={selected.address}
              replacing={!!active}
              disabled={disabled}
              cancel={() => setReview(false)}
              submit={() => {
                setReview(false);
                setReplacing(false);
                change({
                  kind: "prepare",
                  folder,
                  endpoint: {
                    adapter: selected.id,
                    address: selected.address,
                    port: Number(value),
                  },
                  replace: active?.id ?? null,
                  publishAddress: true,
                  acceptTerms: true,
                });
              }}
            />
          ) : (
            <Button
              className="justify-self-start"
              disabled={disabled || !selected || !valid}
              onClick={() => {
                setSelection(selected && adapterKey(selected));
                setPort(value);
                setReview(true);
              }}
            >
              {t("easy.review")}
            </Button>
          )}
        </>
      ) : (
        <p role="alert">{t("easy.noNetwork")}</p>
      )}
      {active && (
        <Button
          className="justify-self-start"
          disabled={disabled}
          variant="outline"
          onClick={() => {
            setReplacing(false);
            setReview(false);
          }}
        >
          {t("easy.keep")}
        </Button>
      )}
    </>
  );
}

interface ConsentProps {
  address: string;
  replacing: boolean;
  disabled: boolean;
  cancel: () => void;
  submit: () => void;
}

function Consent({ address, replacing, disabled, cancel, submit }: ConsentProps) {
  const { t } = useLocalization();
  const [publish, setPublish] = useState(false);
  const [accept, setAccept] = useState(false);
  const [linkError, setLinkError] = useState<string>();
  return (
    <div className="grid gap-3 border-t pt-3">
      <FieldTitle>{t("easy.disclosure")}</FieldTitle>
      {!replacing && <p>{t("easy.moving")}</p>}
      <p>{t("easy.public", { address })}</p>
      <p>{t("easy.outage")}</p>
      <div className="flex flex-wrap gap-x-3">
        {TERMS.map(([id, url]) => (
          <Button
            key={id}
            variant="link"
            className="h-auto p-0 text-left whitespace-normal underline"
            onClick={() => void filePlatform.openUrl(url).catch(() => setLinkError(url))}
          >
            {t(id)}
          </Button>
        ))}
      </div>
      {linkError && (
        <p role="alert" className="select-text">
          {t("easy.linkError", { url: linkError })}
        </p>
      )}
      <PreferenceSwitch
        checked={publish}
        onCheckedChange={setPublish}
        label={t("easy.publish", { address })}
      />
      <PreferenceSwitch checked={accept} onCheckedChange={setAccept} label={t("easy.accept")} />
      <div className="flex flex-wrap gap-2">
        <Button disabled={disabled || !publish || !accept} onClick={submit}>
          {t(replacing ? "easy.confirmReplace" : "easy.register")}
        </Button>
        <Button disabled={disabled} variant="outline" onClick={cancel}>
          {t("easy.cancel")}
        </Button>
      </div>
    </div>
  );
}

interface RetirementProps {
  item: EasyConfiguration;
  disabled: boolean;
  change: (action: Change) => void;
}

function Retirement({ item, disabled, change }: RetirementProps) {
  const { t } = useLocalization();
  const [confirm, setConfirm] = useState(false);
  return (
    <div className="grid gap-2">
      <code className="select-text">{item.hostname || item.endpoint.address}</code>
      {item.warning && <FieldDescription>{t(easyFailure(item.warning))}</FieldDescription>}
      {item.hostname &&
        (confirm ? (
          <>
            <RecoveryWarning />
            <p>{t("easy.permanent", { name: item.hostname })}</p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="destructive"
                disabled={disabled}
                onClick={() => {
                  setConfirm(false);
                  change({ kind: "retire", configuration: item.id, confirm: true });
                }}
              >
                {t("easy.disable")}
              </Button>
              <Button variant="outline" disabled={disabled} onClick={() => setConfirm(false)}>
                {t("easy.cancel")}
              </Button>
            </div>
          </>
        ) : (
          <Button
            variant="outline"
            disabled={disabled}
            className="justify-self-start"
            onClick={() => setConfirm(true)}
          >
            {t("easy.retire")}
          </Button>
        ))}
    </div>
  );
}
