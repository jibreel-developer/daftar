/** What the engine needs to know about a page's document and how to search its text. */
import type { Column } from "./api.ts";
import { wordsOf } from "./pages.ts";

type Json = { [key: string]: unknown };
const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const textOf = (node: unknown): string => {
  if (!isObject(node) || typeof node.type !== "string") throw new Error("a block is malformed");
  if (node.attrs !== undefined && !isObject(node.attrs)) throw new Error("a block is malformed");
  if (node.marks !== undefined && !(Array.isArray(node.marks) && node.marks.every((mark) => isObject(mark) && typeof mark.type === "string")))
    throw new Error("a text style is malformed");
  if (node.type === "text") {
    if (typeof node.text !== "string" || node.text === "") throw new Error("a text is malformed");
    return node.text;
  }
  if (node.type === "hardBreak") return "\n";
  if (node.content === undefined) return "";
  if (!Array.isArray(node.content)) throw new Error("a block is malformed");
  const parts = node.content.map(textOf);
  const inline = node.content.some((child) => child.type === "text" || child.type === "hardBreak");
  return parts.join(inline ? "" : "\n");
};

/** The document's text, one line per block. Throws if `doc` is not an editor document. */
export const plainText = (doc: string): string => {
  const json: unknown = JSON.parse(doc);
  if (!isObject(json) || json.type !== "doc" || !Array.isArray(json.content)) throw new Error("it is not a document");
  return textOf(json)
    .normalize("NFC")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .join("\n");
};

export const EMPTY_DOC = JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] });

export const foldQuery = (query: string) => query.normalize("NFC").toLowerCase().trim();

/** For names that look the same: written with other codes, or with signs that do not show. */
export const looks = (name: string) => name.normalize("NFKC").replace(/\p{Default_Ignorable_Code_Point}+/gu, "").replace(/\s+/g, " ").trim();

export const letters = new Intl.Segmenter(undefined, { granularity: "grapheme" });
/** A name on one plain line: no control characters or turned writing directions, and cut to `most` whole letters. */
export const plainLine = (text: string, most: number) => {
  const clean = text.replace(/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]+/gu, " ").trim();
  return Array.from(letters.segment(clean), (each) => each.segment).slice(0, most).join("").trim();
};

/**
 * Finds `query` (already folded) in `text`. Returns the line around the first match, split in three
 * for highlighting. The highlight covers whole letters: half of "क्षि" would not draw correctly.
 */
export const findIn = (text: string, query: string): [before: string, match: string, after: string] | null => {
  const source = text.normalize("NFC");
  const folded = source.toLowerCase();
  let start = folded.indexOf(query);
  if (query === "" || start < 0) return null;
  let end = start + query.length;
  if (folded.length !== source.length) {
    // A few letters (İ) grow when lowercased, so map folded positions back to the source.
    const from: number[] = [];
    let at = 0;
    for (const letter of source) {
      for (let i = 0; i < letter.toLowerCase().length; i++) from.push(at);
      at += letter.length;
    }
    from.push(at);
    [start, end] = [from[start] ?? at, from[end] ?? at];
  }
  const lineStart = source.lastIndexOf("\n", start - 1) + 1;
  const lineEnd = source.indexOf("\n", end);
  const line = source.slice(lineStart, lineEnd < 0 ? undefined : lineEnd);
  let [a, b] = [start - lineStart, end - lineStart];
  let tail = b;
  for (const { index, segment } of letters.segment(line)) {
    const next = index + segment.length;
    if (index < a && next > a) a = index;
    if (index < b && next > b) tail = b = next;
    if (index < b) continue;
    if (next > b + 160) break;
    tail = next;
  }
  const cut = a > 40 ? line.lastIndexOf(" ", a - 24) + 1 : 0;
  return [(cut ? "…" : "") + line.slice(cut, a), line.slice(a, b), line.slice(b, tail)];
};

/**
 * The words of a row's values, one per line, so search finds rows by them: choice labels, not ids.
 * Goes into `text` in the same write as `props`. Values of deleted columns are left out.
 */
export const propsText = (values: Record<string, unknown>, columns: readonly Column[]): string =>
  columns
    .flatMap((column) => wordsOf(values[column.id], column))
    .map((word) => word.normalize("NFC").replace(/\s+/g, " ").trim())
    .filter((line) => line !== "")
    .join("\n");

/** What search reads for a page: its document's text, then its values' text. */
export const pageText = (docText: string, valuesText: string) => [docText, valuesText].filter((part) => part !== "").join("\n");
