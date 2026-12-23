import { fromMarkdown } from "mdast-util-from-markdown";

export const FRAME_DESTINATION = /^leafdown-frame:([a-zA-Z0-9_-]{1,64})$/u;
interface MarkdownBlock {
  type: string;
  children?: readonly MarkdownBlock[];
  url?: unknown;
  title?: unknown;
  alt?: unknown;
  position?: { start: { offset?: number }; end: { offset?: number } };
}

export const drawingFrameReference = (node: MarkdownBlock, markdown: string) => {
  if (node.type !== "paragraph" || node.children?.length !== 1) return;
  const image = node.children[0];
  if (image.type !== "image" || image.title || typeof image.url !== "string") return;
  const id = FRAME_DESTINATION.exec(image.url)?.[1];
  if (!id) return;
  const source = markdown.slice(image.position?.start.offset, image.position?.end.offset);
  if (source.startsWith("![") && source.endsWith("](leafdown-frame:" + id + ")"))
    return { id, source, description: typeof image.alt === "string" ? image.alt : "" };
};

export const hasDrawingFrame = (markdown: string) => {
  if (!markdown.includes("leafdown-frame:")) return false;
  const visit = (node: MarkdownBlock): boolean =>
    !!drawingFrameReference(node, markdown) || !!node.children?.some(visit);
  return visit(fromMarkdown(markdown));
};
