export interface MermaidTheme {
  dark: boolean;
  background: string;
  block: string;
  node: string;
  border: string;
  subtle: string;
  text: string;
  line: string;
}

export interface MermaidFrameRequest {
  type: "leafdown-mermaid-render";
  id: number;
  source: string;
  theme: MermaidTheme;
}

export type MermaidFrameResponse =
  | { type: "leafdown-mermaid-ready" }
  | { type: "leafdown-mermaid-result"; id: number; svg: string; error?: never }
  | {
      type: "leafdown-mermaid-result";
      id: number;
      error: string;
      svg?: never;
      offset?: number;
      length?: number;
    };

export class MermaidSourceError extends Error {
  readonly line: number;
  readonly column: number;

  constructor(
    message: string,
    source: string,
    readonly offset: number,
    readonly length: number,
  ) {
    super(message);
    const lines = source.slice(0, offset).split(/\r\n?|\n/u);
    this.line = lines.length;
    this.column = lines[lines.length - 1].length + 1;
  }
}

export const mermaidRenderError = (
  source: string,
  message: string,
  offset?: number,
  length?: number,
) => {
  if (
    offset === undefined ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    length === undefined ||
    !Number.isSafeInteger(length) ||
    length < 0 ||
    offset + length > source.length
  )
    return new Error(message);
  return new MermaidSourceError(message, source, offset, length);
};
