import { useId } from "react";

import { Field, FieldLabel } from "@/components/ui/field";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { ArticleTreeNode, ScanMarkdownFolderResult } from "@/features/storage";
import { useLocalization } from "@/lib/i18n";

import type { ConnectedFolder } from "../services/provider";
import type { PendingAction } from "../services/session";

interface Props {
  connection: ConnectedFolder;
  folder: ScanMarkdownFolderResult;
  pending: PendingAction;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}

export function DestinationFolder({
  connection,
  folder,
  pending,
  value,
  disabled,
  onChange,
}: Props) {
  const { t } = useLocalization();
  const id = useId();
  const folders = [""];
  const collect = (nodes: ArticleTreeNode[]) => {
    for (const node of nodes) {
      if (
        node.kind !== "directory" ||
        (pending.action === "move" && pending.directory && node.path === pending.path)
      )
        continue;
      folders.push(connection.relative(node.path));
      collect(node.children);
    }
  };
  collect(folder.tree.children);
  const split = value.lastIndexOf("/") + 1;
  const parent = value.slice(0, Math.max(0, split - 1));
  return (
    <Field className="min-w-0 gap-2">
      <FieldLabel htmlFor={id} className="text-base">
        {t("browser.destination")}
      </FieldLabel>
      <NativeSelect
        id={id}
        className="w-full [&>select]:h-11 [&>select]:bg-card [&>select]:text-base [&>select]:font-medium"
        disabled={disabled}
        value={parent}
        onChange={(event) => {
          const target = event.currentTarget.value;
          onChange((target ? target + "/" : "") + value.slice(split));
        }}
      >
        {!folders.includes(parent) && (
          <NativeSelectOption disabled value={parent}>
            {parent}
          </NativeSelectOption>
        )}
        {folders.map((path) => (
          <NativeSelectOption key={path} value={path}>
            {path || folder.tree.name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </Field>
  );
}
