export interface TextSearchQuery {
  caseSensitive: boolean;
  text: string;
  wholeWord: boolean;
}

// The loader refuses a file holding NUL and the parser replaces one written as a character
// reference, so no run can hold it and no match can reach across it.
export const SEARCHABLE_TEXT_SEPARATOR = "\u0000";

// Combining marks count as part of a word, so `cafe` does not stop short of a decomposed `café`.
const WORD_CHARACTER = String.raw`[\p{L}\p{M}\p{N}_]`;
const WORD_CHARACTER_PATTERN = new RegExp(`^${WORD_CHARACTER}$`, "u");
const WORD_PATTERN = new RegExp(`^${WORD_CHARACTER}+$`, "u");
const REGEXP_SYNTAX_PATTERN = /[\\^$.*+?()[\]{}|]/gu;

const isWordCharacter = (character: string | undefined) =>
  character !== undefined && WORD_CHARACTER_PATTERN.test(character);

/** Whether `text` is one word, as a whole-word search reads words. */
export const isWord = (text: string) => WORD_PATTERN.test(text);

// A boundary is asked for only on an edge the query itself ends in a word character, so a whole-word
// search for `-flag` still finds it after a space or at the start of a line. The separator is not a
// word character, so a run's ends are word boundaries.
export const createSearchPattern = (
  { caseSensitive, text, wholeWord }: TextSearchQuery,
  global = true,
) => {
  if (text === "" || text.includes(SEARCHABLE_TEXT_SEPARATOR)) {
    return null;
  }

  const characters = Array.from(text);
  const literal = text.replace(REGEXP_SYNTAX_PATTERN, String.raw`\$&`);
  const before = wholeWord && isWordCharacter(characters[0]) ? `(?<!${WORD_CHARACTER})` : "";
  const after = wholeWord && isWordCharacter(characters.at(-1)) ? `(?!${WORD_CHARACTER})` : "";

  return new RegExp(
    `${before}${literal}${after}`,
    (global ? "g" : "") + (caseSensitive ? "u" : "iu"),
  );
};

export const createNamePattern = (text: string, caseSensitive = false, wholeWord = false) =>
  createSearchPattern({ text: text.trim(), caseSensitive, wholeWord }, false);
