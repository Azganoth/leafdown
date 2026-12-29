import { useLayoutEffect, useRef, useState } from "react";

import type { HeadingTarget, MilkdownEditorBridge } from "@/features/editor";
import type { OpenMarkdownFileResult } from "@/features/storage";
import { isSamePath, PathMap } from "@/lib/path";

export const useBrowserDocuments = (documents: OpenMarkdownFileResult[]) => {
  const editor = useRef<MilkdownEditorBridge>(null);
  const [drafts] = useState(() => new PathMap<string>());
  const [active, setActive] = useState<{ path: string; content: string; heading?: HeadingTarget }>(
    documents[0],
  );
  useLayoutEffect(() => {
    if (active.heading) editor.current?.navigateToHeading?.(active.heading);
  }, [active]);

  const read = (path: string) =>
    drafts.get(path) ?? documents.find((article) => isSamePath(path, article.path))?.content;
  const open = (path: string, heading?: HeadingTarget) => {
    if (isSamePath(active.path, path)) {
      if (heading) editor.current?.navigateToHeading?.(heading);
      return true;
    }
    const content = read(path);
    if (content === undefined) return false;
    const markdown = editor.current?.getMarkdown();
    if (markdown != null) drafts.set(active.path, markdown);
    setActive({ path, content, heading });
    return true;
  };

  return { active, editor, open, read };
};
