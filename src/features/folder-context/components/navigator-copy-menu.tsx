import {
  ClipboardTypeIcon,
  FileTextIcon,
  FolderTreeIcon,
  LinkIcon,
  BracketsIcon,
  CopyIcon,
} from "lucide-react";

import {
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import { useLocalization } from "@/lib/i18n";
import {
  getMarkdownLinkTarget,
  getRelativePath,
  isPosixPath,
  isSameOrParentPath,
} from "@/lib/path";

import type { ArticleNavigatorRow } from "../utils/articleNavigatorRows";

type CopyEntry = Exclude<ArticleNavigatorRow, { kind: "draft" }>;

interface NavigatorCopyMenuProps {
  actions: NavigatorCopyActions;
  allowHostPaths: boolean;
  documentPath: string | null;
  entries: CopyEntry[];
  folderPath: string;
}

export interface NavigatorCopyActions {
  copyText: (text: string) => void;
  prepareMarkdownLink: (
    label: string,
    path: string,
    documentPath: string | null,
  ) => (() => string) | null;
  formatWikiLinks: (paths: string[], documentPath: string | null) => string | null;
}

const copyLines = (lines: (string | null)[]) =>
  lines.length > 0 && lines.every((line) => line !== null && !/[\r\n]/u.test(line))
    ? lines.join("\n")
    : null;

const projectRelativePath = (folderPath: string, path: string) => {
  if (!isSameOrParentPath(folderPath, path)) return null;
  const relative = getRelativePath(folderPath, path);
  return isPosixPath(folderPath) ? relative : (relative?.replaceAll("/", "\\") ?? null);
};

function NavigatorCopyOptions({
  actions,
  allowHostPaths,
  documentPath,
  entries,
  folderPath,
  names,
}: NavigatorCopyMenuProps & { names: string }) {
  const { t } = useLocalization();
  const directories = entries.filter((entry) => entry.kind === "directory").length;
  const nameKind = directories === entries.length ? "folder" : directories === 0 ? "file" : "mixed";
  const nameItems = [
    {
      icon: FileTextIcon,
      label: t("articleNavigator.menu.copyName", { kind: nameKind }),
      text: names,
    },
    {
      icon: CopyIcon,
      label: t("articleNavigator.menu.path"),
      text: allowHostPaths ? copyLines(entries.map(({ path }) => path)) : null,
    },
    {
      icon: FolderTreeIcon,
      label: t("articleNavigator.menu.relativePath"),
      text: copyLines(entries.map(({ path }) => projectRelativePath(folderPath, path))),
    },
  ];
  const safeLinks =
    allowHostPaths ||
    (documentPath &&
      isSameOrParentPath(folderPath, documentPath) &&
      entries.every(({ path }) => isSameOrParentPath(folderPath, path)));
  const markdown = entries.map((entry) =>
    !safeLinks ||
    (!allowHostPaths && getMarkdownLinkTarget(documentPath, entry.path).startsWith("file:")) ||
    (entry.kind === "unsupportedFile" && entry.restriction === "possibleDrawing")
      ? null
      : actions.prepareMarkdownLink(entry.name, entry.path, documentPath),
  );
  const hasMarkdown = markdown.every((render) => render !== null);
  const wiki =
    safeLinks && documentPath && entries.every((entry) => entry.kind === "file")
      ? actions.formatWikiLinks(
          entries.map(({ path }) => path),
          documentPath,
        )
      : null;

  return (
    <>
      {nameItems.map(
        ({ label, text, icon: Icon }) =>
          text !== null && (
            <ContextMenuItem key={label} onClick={() => actions.copyText(text)}>
              <Icon />
              {label}
            </ContextMenuItem>
          ),
      )}
      {(hasMarkdown || wiki !== null) && <ContextMenuSeparator />}
      {hasMarkdown && (
        <ContextMenuItem
          onClick={() => actions.copyText(markdown.map((render) => render()).join("\n"))}
        >
          <LinkIcon />
          {t("articleNavigator.menu.markdownLink")}
        </ContextMenuItem>
      )}
      {wiki !== null && (
        <ContextMenuItem onClick={() => actions.copyText(wiki)}>
          <BracketsIcon />
          {t("articleNavigator.menu.wikiLink")}
        </ContextMenuItem>
      )}
    </>
  );
}

export function NavigatorCopyMenu(props: NavigatorCopyMenuProps) {
  const { t } = useLocalization();
  const names = copyLines(props.entries.map(({ name }) => name));
  if (names === null) return null;

  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger>
        <ClipboardTypeIcon />
        {t("articleNavigator.menu.copyAs")}
      </ContextMenuSubTrigger>
      <ContextMenuSubContent aria-label={t("articleNavigator.menu.copyAs")}>
        <NavigatorCopyOptions {...props} names={names} />
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}
