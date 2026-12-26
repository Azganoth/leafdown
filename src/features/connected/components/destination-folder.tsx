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
    <label className="grid min-w-0 grid-cols-1 gap-2 font-medium">
      {t("browser.destination")}
      <select
        className="h-11 w-full min-w-0 rounded-md border bg-card px-2 text-base"
        disabled={disabled}
        value={parent}
        onChange={(event) => {
          const target = event.currentTarget.value;
          onChange((target ? target + "/" : "") + value.slice(split));
        }}
      >
        {!folders.includes(parent) && (
          <option disabled value={parent}>
            {parent}
          </option>
        )}
        {folders.map((path) => (
          <option key={path} value={path}>
            {path || folder.tree.name}
          </option>
        ))}
      </select>
    </label>
  );
}
