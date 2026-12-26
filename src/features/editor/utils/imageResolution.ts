import { documentProvider, type ResolveMarkdownImageTargetResult } from "@/features/storage";
import { TaskLimiter } from "@/lib/async";
import { CancellationToken, raceWithCancellation, throwIfCancelled } from "@/lib/cancellation";

import type { MarkdownReferenceContext } from "./markdownReferences";

export type MarkdownImageResolution =
  | Exclude<ResolveMarkdownImageTargetResult, { kind: "renderable" }>
  | { kind: "renderable"; path: string; assetUrl: string };

export interface ResolveMarkdownImageOptions extends MarkdownReferenceContext {
  allowOutsideFolder?: boolean;
  target: string;
}

const MAX_CONCURRENT_IMAGE_RESOLUTIONS = 4;

const imageResolutionTaskLimiter = new TaskLimiter(MAX_CONCURRENT_IMAGE_RESOLUTIONS);

export const resolveMarkdownImage = async (
  {
    allowOutsideFolder = false,
    documentPath,
    folderContextPath,
    target,
  }: ResolveMarkdownImageOptions,
  cancellationToken: CancellationToken = CancellationToken.None,
): Promise<MarkdownImageResolution> => {
  if (/^leafdown-frame:/iu.test(target)) return { kind: "unsupportedTarget" };
  const result = await imageResolutionTaskLimiter.run(
    () =>
      raceWithCancellation(cancellationToken, () =>
        documentProvider.resolveMarkdownImageTarget({
          allowOutsideFolder,
          documentPath,
          folderContextPath,
          target,
        }),
      ),
    cancellationToken,
  );

  if (result.kind === "renderable") {
    if (!documentProvider.capabilities.assetReads) return { kind: "unsupportedTarget" };
    if (!documentProvider.capabilities.nativePaths) {
      try {
        const bytes = await imageResolutionTaskLimiter.run(
          () =>
            raceWithCancellation(cancellationToken, () =>
              documentProvider.readMarkdownImage({
                allowOutsideFolder,
                documentPath,
                folderContextPath,
                target,
              }),
            ),
          cancellationToken,
        );
        return { ...result, assetUrl: URL.createObjectURL(new Blob([bytes])) };
      } catch {
        throwIfCancelled(cancellationToken);
        return { kind: "missing", path: result.path };
      }
    }
    return {
      ...result,
      assetUrl: documentProvider.assetUrl(result.path),
    };
  }

  return result;
};
