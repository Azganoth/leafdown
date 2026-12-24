import { writeDiagnosticOperationFailure } from "@/features/diagnostics";
import { isWindowsPlatform } from "@/lib/platform";

import { isFolderEntryError } from "../utils/folderContextErrors";
import {
  createArticleDirectory,
  createFolderFile,
  openFolderAsset,
  renameFolderEntry,
  trashFolderEntry,
  type CreateArticleDirectoryArgs,
  type CreateFolderFileArgs,
  type RenameFolderEntryArgs,
  type TrashFolderEntryArgs,
} from "./folderContextApi";

type FolderEntryOperation =
  | "openFolderAsset"
  | "createFolderContextFile"
  | "createFolderDirectory"
  | "renameFolderContextEntry"
  | "trashFolderContextEntry";

export type TrashKind = "recycleBin" | "trash";

export const getTrashKind = (): TrashKind => (isWindowsPlatform() ? "recycleBin" : "trash");

export const openFolderContextAsset = (folderPath: string, path: string) =>
  withFailureDiagnostic("openFolderAsset", () => openFolderAsset(folderPath, path));

export const createFolderContextFile = async (args: CreateFolderFileArgs) =>
  (await withFailureDiagnostic("createFolderContextFile", () => createFolderFile(args))).path;

export const createFolderDirectory = async (args: CreateArticleDirectoryArgs) =>
  (await withFailureDiagnostic("createFolderDirectory", () => createArticleDirectory(args))).path;

export const renameFolderContextEntry = async (args: RenameFolderEntryArgs) =>
  withFailureDiagnostic("renameFolderContextEntry", () => renameFolderEntry(args));

export const trashFolderContextEntry = (args: TrashFolderEntryArgs) =>
  withFailureDiagnostic("trashFolderContextEntry", () => trashFolderEntry(args));

const withFailureDiagnostic = async <T>(
  operation: FolderEntryOperation,
  run: () => Promise<T>,
): Promise<T> => {
  try {
    return await run();
  } catch (error) {
    if (isFolderEntryError(error) && error.kind !== "invalidName") {
      void writeDiagnosticOperationFailure({
        context: {
          errorKind: error.kind,
          path: "path" in error ? error.path : undefined,
        },
        feature: "folder-context",
        operation,
      });
    }

    throw error;
  }
};
