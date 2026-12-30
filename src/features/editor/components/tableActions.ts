import type { EditorState } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import {
  ArrowDownIcon,
  ArrowDownFromLineIcon,
  ArrowLeftIcon,
  ArrowLeftFromLineIcon,
  ArrowRightIcon,
  ArrowRightFromLineIcon,
  ArrowUpIcon,
  ArrowUpFromLineIcon,
  Trash2Icon,
  type LucideIcon,
} from "lucide-react";

import type { EditorCommandId } from "../commands";
import * as table from "../commands/formatting/tables";

export interface TableAction {
  commandId: EditorCommandId;
  icon: LucideIcon;
  run: (view: EditorView) => boolean;
  enabled?: (state: EditorState) => boolean;
  destructive?: boolean;
  dividerBefore?: boolean;
}

export const ROW_ACTIONS: readonly TableAction[] = [
  {
    commandId: "format.table.addRowAbove",
    icon: ArrowUpFromLineIcon,
    run: table.addRowAbove,
    enabled: table.canAddRowAbove,
  },
  { commandId: "format.table.addRowBelow", icon: ArrowDownFromLineIcon, run: table.addRowBelow },
  {
    commandId: "format.table.moveRowUp",
    icon: ArrowUpIcon,
    run: table.moveRowUp,
    enabled: (state) => table.canMoveRows(state, -1),
  },
  {
    commandId: "format.table.moveRowDown",
    icon: ArrowDownIcon,
    run: table.moveRowDown,
    enabled: (state) => table.canMoveRows(state, 1),
  },
  {
    commandId: "format.table.deleteRow",
    icon: Trash2Icon,
    run: table.deleteRows,
    enabled: table.canDeleteRows,
    destructive: true,
    dividerBefore: true,
  },
];

export const COLUMN_ACTIONS: readonly TableAction[] = [
  {
    commandId: "format.table.addColumnBefore",
    icon: ArrowLeftFromLineIcon,
    run: table.addColumnBefore,
  },
  {
    commandId: "format.table.addColumnAfter",
    icon: ArrowRightFromLineIcon,
    run: table.addColumnAfter,
  },
  {
    commandId: "format.table.moveColumnLeft",
    icon: ArrowLeftIcon,
    run: table.moveColumnLeft,
    enabled: (state) => table.canMoveColumns(state, -1),
  },
  {
    commandId: "format.table.moveColumnRight",
    icon: ArrowRightIcon,
    run: table.moveColumnRight,
    enabled: (state) => table.canMoveColumns(state, 1),
  },
];

export const DELETE_COLUMN_ACTION: TableAction = {
  commandId: "format.table.deleteColumn",
  icon: Trash2Icon,
  run: table.deleteColumns,
  destructive: true,
  dividerBefore: true,
};
