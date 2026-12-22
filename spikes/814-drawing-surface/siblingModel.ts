import { bytes, LIMITS, validate, type Surface } from "./model.ts";

export interface DrawingPair {
  markdown: string;
  drawing: Surface;
}
export const encodePair = (pair: DrawingPair) => ({
  markdown: pair.markdown,
  drawing: JSON.stringify(pair.drawing, null, 2) + "\n",
});
export function decodePair(markdown: string, drawing: string): DrawingPair {
  if (bytes(markdown) > LIMITS.file || bytes(drawing) > LIMITS.payload)
    throw new Error("Pair exceeds prototype limits");
  return { markdown, drawing: validate(JSON.parse(drawing), true) };
}
export class PairHistory {
  private entries: string[];
  private cursor = 0;
  private clean: string;
  constructor(pair: DrawingPair) {
    this.entries = [JSON.stringify(pair)];
    this.clean = this.entries[0];
  }
  get pair(): DrawingPair {
    return JSON.parse(this.entries[this.cursor]) as DrawingPair;
  }
  get dirty() {
    return this.entries[this.cursor] !== this.clean;
  }
  commit(pair: DrawingPair) {
    const entry = JSON.stringify(pair);
    if (entry === this.entries[this.cursor]) return;
    this.entries.splice(++this.cursor);
    this.entries.push(entry);
  }
  undo() {
    this.cursor = Math.max(0, this.cursor - 1);
  }
  redo() {
    this.cursor = Math.min(this.entries.length - 1, this.cursor + 1);
  }
  saved() {
    this.clean = this.entries[this.cursor];
  }
}
