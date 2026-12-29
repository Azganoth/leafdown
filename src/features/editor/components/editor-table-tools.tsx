import { serializerCtx, type Editor } from "@milkdown/kit/core";
import type { EditorState } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import {
  AlignCenterIcon,
  AlignLeftIcon,
  AlignRightIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  MaximizeIcon,
  type LucideIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useCopyText } from "@/lib/copyText";
import { useLocalization } from "@/lib/i18n";

import * as table from "../commands/formatting/tables";
import { finalizeSourceProjection } from "../plugins/sourceProjection";
import { getSelectedTableRect } from "../utils/tables";

interface ToolProps {
  label: string;
  icon: LucideIcon;
  pressed?: boolean;
  run: () => void;
}
export function BlockTool({ label, icon: Icon, pressed, run }: ToolProps) {
  return (
    <Button
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      size="icon-sm"
      variant="ghost"
      className="shrink-0 aria-pressed:bg-primary/10 aria-pressed:text-selected-foreground"
      onClick={run}
    >
      <Icon />
    </Button>
  );
}

export function CopyTool({ label, read }: { label: string; read: () => string }) {
  const { t } = useLocalization();
  const { copy, copied } = useCopyText();
  return (
    <BlockTool
      label={copied !== undefined ? t("editor.copied") : label}
      icon={copied !== undefined ? CheckIcon : CopyIcon}
      run={() => void copy(read())}
    />
  );
}

export function FullscreenTool({ open }: { open: () => void }) {
  const { t } = useLocalization();
  return <BlockTool label={t("command.view.fullscreen")} icon={MaximizeIcon} run={open} />;
}

type Entry = [string, (view: EditorView) => boolean, boolean?];
function TableMenu({
  label,
  entries,
  view,
}: {
  label: string;
  entries: Entry[];
  view: EditorView;
}) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-1 text-xs sm:px-2 sm:text-[0.8125rem]/5"
          />
        }
      >
        {label}
        <ChevronDownIcon className="size-3" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" finalFocus={false}>
        {entries.map(([name, command, enabled = true]) => (
          <DropdownMenuItem
            key={name}
            disabled={!enabled}
            onClick={() => {
              command(view);
              view.focus();
            }}
          >
            {name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function EditorTableTools({
  editor,
  state,
  view,
  open,
}: {
  editor: Editor;
  state: EditorState;
  view: EditorView;
  open?: () => void;
}) {
  const { t } = useLocalization();
  const rect = getSelectedTableRect(state);
  if (!rect) return null;
  const alignment = table.getTableColumnAlignment(state);
  const alignments = [
    ["left", AlignLeftIcon, t("editor.contextPopup.table.alignLeft")],
    ["center", AlignCenterIcon, t("editor.contextPopup.table.alignCenter")],
    ["right", AlignRightIcon, t("editor.contextPopup.table.alignRight")],
  ] as const;
  const CurrentAlignment = alignments.find(([side]) => side === alignment)?.[1] ?? AlignLeftIcon;
  const align = (side: table.TableColumnAlignment) => {
    table.setTableColumnAlignment(view, alignment === side ? null : side);
    view.focus();
  };
  return (
    <>
      {view.editable && (
        <>
          <TableMenu
            view={view}
            label={t("editor.block.row")}
            entries={[
              [
                t("command.format.table.addRowAbove"),
                table.addRowAbove,
                table.canAddRowAbove(state),
              ],
              [t("command.format.table.addRowBelow"), table.addRowBelow],
              [t("command.format.table.moveRowUp"), table.moveRowUp, table.canMoveRows(state, -1)],
              [
                t("command.format.table.moveRowDown"),
                table.moveRowDown,
                table.canMoveRows(state, 1),
              ],
              [
                t("command.format.table.deleteRow"),
                table.deleteRows,
                table.canDeleteRows(state) && rect.map.height - (rect.bottom - rect.top) > 1,
              ],
            ]}
          />
          <TableMenu
            view={view}
            label={t("editor.block.column")}
            entries={[
              [t("command.format.table.addColumnBefore"), table.addColumnBefore],
              [t("command.format.table.addColumnAfter"), table.addColumnAfter],
              [
                t("command.format.table.moveColumnLeft"),
                table.moveColumnLeft,
                table.canMoveColumns(state, -1),
              ],
              [
                t("command.format.table.moveColumnRight"),
                table.moveColumnRight,
                table.canMoveColumns(state, 1),
              ],
              [
                t("command.format.table.deleteColumn"),
                table.deleteColumns,
                rect.right - rect.left < rect.map.width,
              ],
            ]}
          />

          <span className="mx-1 hidden h-4 border-l sm:block" />
          <div className="hidden sm:flex">
            {alignments.map(([side, icon, label]) => (
              <BlockTool
                key={side}
                label={label}
                icon={icon}
                pressed={alignment === side}
                run={() => align(side)}
              />
            ))}
          </div>
          <div className="sm:hidden">
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger
                render={
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t("menu.format.table.columnAlignment")}
                  />
                }
              >
                <CurrentAlignment />
              </DropdownMenuTrigger>
              <DropdownMenuContent finalFocus={false}>
                {alignments.map(([side, Icon, label]) => (
                  <DropdownMenuItem key={side} onClick={() => align(side)}>
                    <Icon />
                    {label}
                    {alignment === side && <CheckIcon className="ml-auto" />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <span className="mx-1 h-4 border-l" />
        </>
      )}
      <CopyTool
        label={t("editor.block.copyTable")}
        read={() => {
          finalizeSourceProjection(view);
          const node = getSelectedTableRect(view.state)?.table ?? rect.table;
          return editor.ctx.get(serializerCtx)(state.schema.topNodeType.create(null, node));
        }}
      />
      {open && <FullscreenTool open={open} />}
    </>
  );
}
