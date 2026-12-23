/**
 * The formula language: read, check, work out. Pure, so the engine and the view share it.
 *
 * A formula is stored with its columns by id, `{id}` and `{link id}.{id}`, and shown with their names,
 * `[Name]` and `[Link].[Name]`. Nothing here runs text as code: it is read by the small parser below.
 */
import type { Column, Page } from "./api.ts";
import { columnOf, columnsOf, databasesOf, isTrashedSide, linkedRows, type Side, targetProblem } from "./links.ts";
import { fits, pageById, valuesOf } from "./pages.ts";

// ── Exact numbers ────────────────────────────────────────────────────────────
// Money must not drift: as doubles 1180.10 − 1180 − 0.10 is not 0, so a cleared bill would say Due.

/** A fraction of two whole numbers, `d` above zero. Not always in lowest terms: compare with `compare`, never by its parts. */
export type Exact = { readonly n: bigint; readonly d: bigint };

const ZERO: Exact = { n: 0n, d: 1n };
const SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const abs = (n: bigint) => (n < 0n ? -n : n);
const gcd = (a: bigint, b: bigint) => {
  // Amounts are small, and plain numbers are many times quicker here than BigInts.
  if (a <= SAFE && b <= SAFE) {
    let [x, y] = [Number(a), Number(b)];
    // Not [x, y] = [y, x % y], for which WebKit makes an array each time: this runs thousands of times on every edit.
    while (y) {
      const rest = x % y;
      x = y;
      y = rest;
    }
    return BigInt(x);
  }
  while (b) [a, b] = [b, a % b];
  return a;
};
const exact = (n: bigint, d: bigint): Exact => {
  if (d < 0n) [n, d] = [-n, -d];
  if (d === 1n) return { n, d };
  const shared = gcd(abs(n), d);
  return shared === 1n ? { n, d } : { n: n / shared, d: d / shared };
};
const tens: bigint[] = [];
const ten = (places: number) => (tens[places] ??= 10n ** BigInt(places));

/** "12", "0.5", ".5" and "1.5e-7", which is how a double prints, as an exact number. */
const fromDecimal = (text: string): Exact => {
  const [, sign = "", whole = "", part = "", power = "0"] = /^(-?)(\d*)\.?(\d*)(?:e([+-]?\d+))?$/.exec(text) ?? [];
  const digits = BigInt(`${whole}${part}` || "0") * (sign ? -1n : 1n);
  const shift = Number(power) - part.length;
  return shift >= 0 ? { n: digits * ten(shift), d: 1n } : exact(digits, ten(-shift));
};
/** A stored number as what was typed: its shortest decimal text, so 1180.1 is 11801/10 and not the double's binary value. */
export const exactOf = (value: number): Exact => (Number.isFinite(value) ? fromDecimal(String(value)) : ZERO);

const plus = (a: Exact, b: Exact): Exact => (a.d === b.d ? { n: a.n + b.n, d: a.d } : exact(a.n * b.d + b.n * a.d, a.d * b.d));
const negate = (a: Exact): Exact => ({ n: -a.n, d: a.d });
const times = (a: Exact, b: Exact) => exact(a.n * b.n, a.d * b.d);
const over = (a: Exact, b: Exact) => exact(a.n * b.d, a.d * b.n);
const compare = (a: Exact, b: Exact) => {
  const gap = a.n * b.d - b.n * a.d;
  return gap < 0n ? -1 : gap > 0n ? 1 : 0;
};
/** The number without its sign, times 10^places, as a whole number. Halves go away from zero. */
const scaledOf = (value: Exact, places: number) => {
  const scaled = abs(value.n) * ten(places);
  const whole = scaled / value.d;
  return (scaled % value.d) * 2n >= value.d ? whole + 1n : whole;
};
const rounded = (value: Exact, places: number): Exact => {
  if (value.d === 1n) return value;
  const scaled = scaledOf(value, places);
  return exact(value.n < 0n ? -scaled : scaled, ten(places));
};

/** Added up exactly, empty cells left out. For the table footer and anything else that totals what is shown. */
export const total = (values: Iterable<number | Exact | null>): Exact => {
  let sum = ZERO;
  for (const value of values) if (value !== null) sum = plus(sum, typeof value === "number" ? exactOf(value) : value);
  return sum;
};

const indian = (whole: string) => (whole.length <= 3 ? whole : `${whole.slice(0, -3).replace(/\B(?=(\d\d)+$)/g, ",")},${whole.slice(-3)}`);
/** More decimals than any stored number has, so "all of them". */
const EVERY = 340;
/**
 * A number as its column shows it. Rupees: ₹, Indian grouping, every decimal the number has, and −₹50
 * for a negative. Plain: no grouping, ten decimals at most. Formula results come here already rounded.
 */
export const numberText = (value: number | Exact, column: Pick<Column, "format">): string => {
  const number = typeof value === "number" ? exactOf(value) : value;
  const rupees = column.format === "rupees";
  // Paise need 2 places, not 340 digits: a formula column is thousands of these on every edit.
  const places = number.d === 1n ? 0 : 100n % number.d === 0n ? 2 : rupees ? EVERY : 10;
  const scaled = scaledOf(number, places);
  const digits = scaled.toString().padStart(places + 1, "0");
  const whole = digits.slice(0, digits.length - places);
  const part = digits.slice(digits.length - places).replace(/0+$/, "");
  const sign = scaled === 0n || number.n >= 0n ? "" : rupees ? "−" : "-";
  return `${sign}${rupees ? `₹${indian(whole)}` : whole}${part && `.${part}`}`;
};

/** What a typed number means; NaN when it is not one. Empty → null. Takes back what `numberText` shows. */
export const readNumber = (text: string) => {
  const bare = text.replace(/[₹,\s]/g, "").replace("−", "-");
  return bare === "" ? null : Number(bare);
};

// ── Days ─────────────────────────────────────────────────────────────────────
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12-20" → "20 Dec 2026". */
export const dayText = (day: string) => `${+day.slice(8)} ${MONTHS[+day.slice(5, 7) - 1]} ${day.slice(0, 4)}`;

const DAY = 86_400_000;
/** A day as a count of days, so adding 30 is adding 30. */
const dayOf = (iso: string) => {
  const date = new Date(0);
  date.setUTCFullYear(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8)); // Not Date.UTC, which reads years under 100 as 19xx.
  return date.getTime() / DAY;
};
const isoOf = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
const [FIRST_DAY, LAST_DAY] = [dayOf("0001-01-01"), dayOf("9999-12-31")];

// ── Reading the text ─────────────────────────────────────────────────────────
export const MAX_LENGTH = 2000;
export const MAX_DEPTH = 50;
/** How many formula columns may feed one another in a row. Each one is a step deeper when a cell is worked out. */
const MAX_CHAIN = 50;
const TOO_LONG = "Longer than 2,000 characters";
const DELETED = "A column was deleted";

/** Thrown inside this file for anything wrong with a formula or a row. It never leaves: every export catches it. */
class Problem {
  constructor(readonly message: string) {}
}
const fail = (message: string): never => {
  throw new Problem(message);
};
/**
 * No cell may work for long. A chain of 1,000 multiplications can build numbers of a million digits,
 * so every step of a formula stops at 1,024 bits (about 300 digits): just above the largest number a
 * cell can store, and far past any amount. The test is two comparisons. Stored numbers are read whatever
 * their size; only formulas come through here, so `total`, `exactOf` and `numberText` never throw.
 */
const HUGE = 1n << 1024n;
const held = (value: Exact): Exact => (value.n > HUGE || value.n < -HUGE || value.d > HUGE ? fail("Too large") : value);

const messageOf = (thrown: unknown, other: string) => (thrown instanceof Problem ? thrown.message : other);

/** `text` is the value: a number's digits, a text without its quotes, a column's id or name, or what is wrong ("bad"). */
type Token = { type: "number" | "text" | "ref" | "word" | "sign" | "bad"; text: string; from: number; to: number };

const PATTERNS = [
  ["number", /(?:\d+\.?\d*|\.\d+)/y],
  ["word", /[\p{L}_][\p{L}\p{N}_]*/uy],
  ["sign", /(?:!=|<=|>=|[-+*/%&(),.=<>])/y],
] as const;

/**
 * Stored text has its columns as `{id}`, typed text as `[Name]`; the other pair of brackets is refused. Never throws.
 * A Mac may turn " into “ or ” while typing, and which one depends on the caret: a text opened by either ends at any of the three.
 */
const tokens = (text: string, typed: boolean): Token[] => {
  const [open, close] = typed ? "[]" : "{}";
  const list: Token[] = [];
  let at = 0;
  /** From just after an opening mark to its end, which is any of `ends`. The end mark written twice is the mark itself. */
  const inside = (ends: string) => {
    let found = "";
    for (;;) {
      let stop = at;
      while (stop < text.length && !ends.includes(text[stop]!)) stop++;
      if (stop === text.length) return null;
      found += text.slice(at, stop);
      at = stop + 1;
      if (text[at] !== text[stop]) return found;
      found += text[stop];
      at++;
    }
  };
  while (at < text.length) {
    const from = at;
    const char = String.fromCodePoint(text.codePointAt(at)!);
    if (/\s/.test(char)) at++;
    else if (char === '"' || char === "“" || char === "”" || char === open) {
      at++;
      const found = inside(char === open ? close! : char === '"' ? '"' : "“”\"");
      if (found === null) at = text.length;
      list.push(found === null ? { type: "bad", text: `A ${char} is not closed`, from, to: at } : { type: char === open ? "ref" : "text", text: found, from, to: at });
    } else {
      const pattern = PATTERNS.find(([, each]) => {
        each.lastIndex = at;
        return each.test(text);
      });
      at = pattern ? pattern[1].lastIndex : at + char.length;
      list.push(pattern ? { type: pattern[0], text: text.slice(from, at), from, to: at } : { type: "bad", text: `${char} is not expected here`, from, to: at });
    }
  }
  return list;
};

/** The columns in a list of tokens: one alone, or two with a dot, which is a column of the linked rows. */
const pairs = (list: readonly Token[]) => {
  const found: { link: Token | null; column: Token }[] = [];
  for (let i = 0; i < list.length; i++) {
    const [first, dot, second] = [list[i]!, list[i + 1], list[i + 2]];
    if (first.type !== "ref") continue;
    const dotted = dot?.type === "sign" && dot.text === "." && second?.type === "ref";
    found.push(dotted ? { link: first, column: second } : { link: null, column: first });
    if (dotted) i += 2;
  }
  return found;
};

type Node =
  | { op: "number"; value: Exact }
  | { op: "text"; value: string }
  /** With `link`: the column of the rows linked through it. */
  | { op: "ref"; link: string | null; column: string }
  | { op: "minus"; of: Node }
  /** `count` percent signs in a row, so "1%%%…" is one step and not a tower. */
  | { op: "percent"; of: Node; count: number }
  // Chains are flat lists, so a long one is a loop and never a deep tree.
  | { op: "add"; parts: { of: Node; minus: boolean }[] }
  | { op: "times"; parts: { of: Node; over: boolean }[] }
  | { op: "join"; parts: Node[] }
  | { op: "compare"; sign: string; left: Node; right: Node }
  | { op: "call"; name: string; args: Node[] };

export type Ref = { readonly link: string | null; readonly column: string };
/** A stored formula as read. `refs` are taken from the tokens, so they are there even when the rest cannot be read. */
export type Parsed = ({ readonly tree: Node } | { readonly error: string }) & { readonly refs: readonly Ref[] };

const COMPARE = new Set(["=", "!=", "<", ">", "<=", ">="]);

/** Tightest first: %, a minus in front, * /, + -, &, then one comparison. */
const read = (stored: string, list: readonly Token[]): Node => {
  let at = 0;
  let depth = 0;
  const is = (sign: string) => list[at]?.type === "sign" && list[at]!.text === sign;
  const unexpected = (): never => {
    const token = list[at];
    if (!token) return fail("The formula stops too early");
    const shown = stored.slice(token.from, token.to);
    return fail(token.type === "bad" ? token.text : `${shown.length > 20 ? `${shown.slice(0, 20)}…` : shown} is not expected here`);
  };
  /** Brackets, a function's values and a minus in front each go one level deeper. */
  const deeper = (inner: () => Node) => {
    if (++depth > MAX_DEPTH) fail(`More than ${MAX_DEPTH} levels deep`);
    const found = inner();
    depth--;
    return found;
  };
  const close = () => {
    if (at >= list.length) fail("A ( is not closed");
    if (!is(")")) unexpected();
    at++;
  };

  const comparison = (): Node => {
    const left = join();
    const token = list[at];
    if (token?.type !== "sign" || !COMPARE.has(token.text)) return left;
    at++;
    const right = join();
    if (list[at]?.type === "sign" && COMPARE.has(list[at]!.text)) fail("Compare two values at a time");
    return { op: "compare", sign: token.text, left, right };
  };
  const join = (): Node => {
    const parts = [add()];
    while (is("&")) {
      at++;
      parts.push(add());
    }
    return parts.length === 1 ? parts[0]! : { op: "join", parts };
  };
  const add = (): Node => {
    const parts = [{ of: product(), minus: false }];
    while (is("+") || is("-")) {
      const minus = is("-");
      at++;
      parts.push({ of: product(), minus });
    }
    return parts.length === 1 ? parts[0]!.of : { op: "add", parts };
  };
  const product = (): Node => {
    const parts = [{ of: signed(), over: false }];
    while (is("*") || is("/")) {
      const over = is("/");
      at++;
      parts.push({ of: signed(), over });
    }
    return parts.length === 1 ? parts[0]!.of : { op: "times", parts };
  };
  const signed = (): Node => {
    if (!is("-")) return percent();
    at++;
    return deeper(() => ({ op: "minus", of: signed() }));
  };
  const percent = (): Node => {
    const of = single();
    let count = 0;
    for (; is("%"); at++) count++;
    return count ? { op: "percent", of, count } : of;
  };
  const single = (): Node => {
    const token = list[at];
    if (token?.type === "number") {
      at++;
      return { op: "number", value: held(fromDecimal(token.text)) };
    }
    if (token?.type === "text") {
      at++;
      return { op: "text", value: token.text };
    }
    if (token?.type === "ref") {
      at++;
      if (!is(".")) return { op: "ref", link: null, column: token.text };
      at++;
      const column = list[at];
      if (column?.type !== "ref") return unexpected();
      at++;
      if (is(".")) fail("Only one step across a link: put a formula in the middle database");
      return { op: "ref", link: token.text, column: column.text };
    }
    if (token?.type === "word" && list[at + 1]?.type === "sign" && list[at + 1]!.text === "(") {
      at += 2;
      return deeper(() => {
        const args: Node[] = [];
        if (!is(")"))
          do args.push(comparison());
          while (is(",") && ++at);
        close();
        return { op: "call", name: token.text.toLowerCase(), args };
      });
    }
    if (!is("(")) return unexpected();
    at++;
    return deeper(() => {
      const found = comparison();
      close();
      return found;
    });
  };

  if (list.length === 0) fail("The formula is empty");
  const tree = comparison();
  if (at < list.length) unexpected();
  return tree;
};

// Kept by text: a formula is the same in every page list, and every edit brings a new list.
const parsed = new Map<string, Parsed>();
/** A stored formula as a tree, or why it cannot be read. The same object for the same text. Never throws. */
export const parse = (stored: string): Parsed => {
  let found = parsed.get(stored);
  if (found) return found;
  const list = tokens(stored, false);
  const refs = pairs(list).map(({ link, column }) => ({ link: link?.text ?? null, column: column.text }));
  try {
    found = { tree: stored.length > MAX_LENGTH ? fail(TOO_LONG) : read(stored, list), refs };
  } catch (thrown) {
    found = { error: messageOf(thrown, "The formula cannot be read"), refs };
  }
  if (parsed.size > 500) parsed.clear();
  parsed.set(stored, found);
  return found;
};

/** The columns a stored formula names, by id. Braces inside "…" are text, not columns. */
export const refsOf = (stored: string): readonly Ref[] => parse(stored).refs;

// ── Names ────────────────────────────────────────────────────────────────────
const GONE = "deleted column";
const nameOf = (column: Pick<Column, "name">) => column.name || "Untitled";

/** A stored formula as the user reads it. Everything but the columns is kept as typed. A column that is gone reads [deleted column]. */
export const toNames = (pages: readonly Page[], database: string, stored: string): string => {
  let shown = "";
  let done = 0;
  for (const { link, column } of pairs(tokens(stored, false))) {
    const side = link ? columnOf(pages, database, link.text) : undefined;
    // After a dot the column is one of the linked database.
    const found = link ? (side?.type === "relation" ? columnOf(pages, side.target!, column.text) : undefined) : columnOf(pages, database, column.text);
    for (const [token, named] of link ? ([[link, side], [column, found]] as const) : ([[column, found]] as const)) {
      shown += `${stored.slice(done, token.from)}[${(named ? nameOf(named) : GONE).replaceAll("]", "]]")}]`;
      done = token.to;
    }
  }
  return shown + stored.slice(done);
};

/** The one column with this name, exactly as written. Two with the same name cannot be told apart, so that is refused. */
const named = (pages: readonly Page[], database: string, typed: string): Side => {
  const name = typed.normalize("NFC");
  // What `toNames` shows for a column that is gone must never save, even if a column is really called that.
  if (name === GONE) fail(DELETED);
  const found = columnsOf(pages, database).filter((column) => nameOf(column).normalize("NFC") === name);
  if (found.length > 1) {
    // Without this the user would look for a second column that is nowhere to be seen.
    const hidden = found.find((column) => column.hidden);
    const seen = found.filter((column) => !column.hidden).length;
    if (!hidden || seen > 1) fail(`Two columns are called ${name}. Rename one.`);
    const titleOf = (id: string) => pageById(pages, id)?.title || "Untitled";
    const where = `“Show in ${titleOf(database)}” in the menu of the column ${hidden!.back || "Untitled"} in ${titleOf(hidden!.from!)}`;
    fail(`Two columns are called ${name}. ${seen ? "One is hidden. To see it" : "They are hidden. To see one"}, choose ${where}. Then rename one.`);
  }
  return found[0] ?? fail(`There is no column called ${name}`);
};

/**
 * What the user typed, as it is stored: each `[Name]` becomes `{id}`. Only the names are settled here;
 * whether the formula works is asked with `checkOf`, on a page list that has it in the schema.
 */
export const fromNames = (pages: readonly Page[], database: string, typed: string): { stored: string } | { error: string } => {
  const list = tokens(typed, true);
  const bad = list.find((token) => token.type === "bad");
  if (bad) return { error: bad.text };
  let stored = "";
  let done = 0;
  try {
    for (const { link, column } of pairs(list)) {
      const side = link ? named(pages, database, link.text) : null;
      if (side && side.type !== "relation") fail(`${nameOf(side)} is not a link`);
      const found = named(pages, side ? side.target! : database, column.text);
      for (const [token, id] of link ? ([[link, side!.id], [column, found.id]] as const) : ([[column, found.id]] as const)) {
        stored += `${typed.slice(done, token.from)}{${id.replaceAll("}", "}}")}}`;
        done = token.to;
      }
    }
  } catch (thrown) {
    return { error: messageOf(thrown, "The formula cannot be read") };
  }
  stored += typed.slice(done);
  return stored.length > MAX_LENGTH ? { error: TOO_LONG } : { stored };
};

// ── Checking a whole column ──────────────────────────────────────────────────
export type Kind = "number" | "text" | "date" | "bool";
/**
 * A value while a row is worked out, by its kind: a number is an `Exact`, a text a string ("" when
 * empty), a date a count of days, yes/no a boolean. Null is empty.
 */
type Value = Exact | string | number | boolean | null;
/**
 * The totals over linked rows that a cell read, by row + link: which of the linked rows were left out
 * because they were empty, out of how many. Rows, not totals: two totals over the same link that both
 * miss one row have one empty row. Totals without an empty row are kept as well, so that the count is
 * still right after it travels: one empty job under three customers with four jobs each is 1 of 12.
 */
export type Skipped = ReadonlyMap<string, { readonly link: string; readonly empty: ReadonlySet<string>; readonly linked: number }>;
const NO_ROWS: ReadonlySet<string> = new Set();
const NONE_SKIPPED: Skipped = new Map();
/** Adds a total to what a cell has read so far. A set already there may belong to a kept result, so it is never changed. */
const skip = (at: At, key: string, link: string, empty: ReadonlySet<string>, linked: number) => {
  at.own ??= new Map(at.skipped);
  at.skipped = at.own;
  const known = at.own.get(key)?.empty ?? NO_ROWS;
  at.own.set(key, { link, empty: known.size === 0 ? empty : empty.size === 0 ? known : new Set([...known, ...empty]), linked });
};
/** Adds all the totals that another cell read. The first ones are taken as they are, not copied: every row may pull one value that sits above thousands of totals. */
const skipAll = (at: At, all: Skipped) => {
  if (at.skipped.size === 0) at.skipped = all;
  else if (at.skipped !== all) for (const [key, { link, empty, linked }] of all) skip(at, key, link, empty, linked);
};
/** The row being worked out. `skipped` fills as totals are read, and ends up on the result. `own` is the same map once this row has one that it may change. */
type At = { row: Page; today: number; skipped: Skipped; own: Map<string, { readonly link: string; readonly empty: ReadonlySet<string>; readonly linked: number }> | null };

/** A piece of a formula, checked: its kind is known before any row is read. */
type Part = {
  kind: Kind;
  run: (at: At) => Value;
  /** A column is somewhere inside. Rule 1 asks this: a typed number is not "a value". */
  column: boolean;
  /** A column in rupees is somewhere inside. */
  rupees: boolean;
  /** The column's name when this is a column and nothing else. */
  name: string | null;
};
type Checked = { error: string } | { kind: Kind; format: "plain" | "rupees"; run: Part["run"]; depth: number };
type Book = {
  checks: Map<string, Checked>;
  day: string | null;
  results: Map<string, Result>;
};

const WORD: Record<Kind, string> = { number: "a Number", text: "Text", date: "a Date", bool: "Yes/No" };
const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1);
/** "Rate is Text, a Number is needed", or "+ takes a Number, not Text" when the part is not a column. */
const need = (part: Pick<Part, "kind" | "name">, kind: Kind, by: string) => {
  if (part.kind !== kind) fail(part.name !== null ? `${part.name} is ${WORD[part.kind]}, ${WORD[kind]} is needed` : `${by} takes ${WORD[kind]}, not ${WORD[part.kind]}`);
};
const emptyOf = (kind: Kind): Value => (kind === "text" ? "" : null);
const keyOf = (database: string, column: string) => `${database}\n${column}`;

/**
 * Rule 1 for a number comparison: an empty counts as 0 when the other side is a column with a value.
 * Null when there is no answer: both empty, or the filled side was only typed.
 */
const beside = (a: Exact | null, aColumn: boolean, b: Exact | null, bColumn: boolean): [Exact, Exact] | null => {
  if (a !== null && b !== null) return [a, b];
  if (a === null && b === null) return null;
  return (a === null ? bColumn : aColumn) ? [a ?? ZERO, b ?? ZERO] : null;
};
const wholeDays = (days: Exact) => {
  if (days.n % days.d !== 0n) fail("Not a whole number of days");
  const whole = days.n / days.d;
  return abs(whole) > 10_000_000n ? fail("Too large") : Number(whole);
};
const inYears = (day: number) => (day < FIRST_DAY || day > LAST_DAY ? fail("Too large") : day);
// One fixed locale, so the same notebook sorts the same on every Mac.
const collator = new Intl.Collator("en");
const byCodePoint = (a: string, b: string) => {
  const [x, y] = [Array.from(a), Array.from(b)];
  const at = x.findIndex((each, i) => each !== y[i]);
  return at < 0 ? x.length - y.length : y[at] === undefined ? 1 : x[at]!.codePointAt(0)! - y[at].codePointAt(0)!;
};
/** Dictionary order. Texts the dictionary calls equal but that differ are told apart by their characters, so only equal texts are equal. */
const textOrder = (a: string, b: string) => (a === b ? 0 : collator.compare(a, b) || byCodePoint(a, b));
const answer = (sign: string, order: number) =>
  sign === "=" ? order === 0 : sign === "!=" ? order !== 0 : sign === "<" ? order < 0 : sign === ">" ? order > 0 : sign === "<=" ? order <= 0 : order >= 0;

/** Turns one formula into something that runs per row, or throws a `Problem` for the whole column. */
const checker = (pages: readonly Page[], book: Book, database: string) => {
  const missing = (base: string, id: string) => fail(isTrashedSide(pages, base, id) ? "The linked database is in the trash" : DELETED);

  /** How a column's value is read from a row of its database. */
  const reader = (base: string, column: Side): Pick<Part, "kind" | "rupees"> & { read: (row: Page, at: At) => Value } => {
    const stored = (row: Page) => valuesOf(row)[column.id];
    switch (column.type) {
      case "title":
        return { kind: "text", rupees: false, read: (row) => row.title };
      case "text":
      case "url":
        return { kind: "text", rupees: false, read: (row) => (typeof stored(row) === "string" ? (stored(row) as string) : "") };
      case "select":
        return { kind: "text", rupees: false, read: (row) => column.choices?.find((choice) => choice.id === stored(row))?.label ?? "" };
      case "number":
        return { kind: "number", rupees: column.format === "rupees", read: (row) => (fits(stored(row), column) ? exactOf(stored(row) as number) : null) };
      case "date":
        return { kind: "date", rupees: false, read: (row) => (fits(stored(row), column) ? dayOf(stored(row) as string) : null) };
      case "checkbox":
        return { kind: "bool", rupees: false, read: (row) => stored(row) === true }; // Unticked is no, not empty.
      case "multi":
        return fail(`${nameOf(column)} is a Multi-select, which formulas cannot use`);
      case "relation":
        return fail(`${nameOf(column)} is a link: use it with a column, sum or count`);
      case "formula": {
        // Columns are checked in the order they use each other, so this one is done. Its error is this column's too.
        const checked = book.checks.get(keyOf(base, column.id)) ?? fail(DELETED);
        if ("error" in checked) return fail(checked.error);
        const { kind } = checked;
        return {
          kind,
          rupees: kind === "number" && checked.format === "rupees",
          read: (row, at) => {
            const result = work(book, row, column.id, at.today);
            if (result.kind === "error") fail(result.message); // An error passes on to everything that uses it.
            if (result.skipped) skipAll(at, result.skipped);
            if (result.kind === "number") return result.exact; // Rounded as shown, so totals match the visible rows.
            return result.kind === "text" ? result.text : result.kind === "date" ? dayOf(result.day) : result.kind === "bool" ? result.yes : emptyOf(kind);
          },
        };
      }
    }
  };

  /** A link column of this database, with its linked database there to be read. */
  const linkOf = (id: string): Side => {
    const side = columnOf(pages, database, id) ?? missing(database, id);
    if (side.type !== "relation") fail(`${nameOf(side)} is not a link`);
    const problem = targetProblem(pages, side.target);
    return problem === null ? side : fail(problem);
  };
  /** `{link}.{column}`: the link, and how the column is read from a linked row. */
  const across = (node: Node & { op: "ref" }) => {
    const side = linkOf(node.link!);
    const column = columnOf(pages, side.target!, node.column) ?? missing(side.target!, node.column);
    return { side, column, ...reader(side.target!, column) };
  };
  /** The linked rows that are there. From the main side one in the trash is an error: loud beats low. */
  const linked = (at: At, side: Side) => {
    const { alive, trashed } = linkedRows(pages, at.row, side);
    return trashed.length > 0 ? fail("Linked row is in the trash") : alive;
  };

  const numbers = (node: Node, by: string) => {
    const part = build(node);
    need(part, "number", by);
    return part as Omit<Part, "run"> & { run: (at: At) => Exact | null };
  };
  const anyOf = (parts: readonly Part[]) => ({ column: parts.some((part) => part.column), rupees: parts.some((part) => part.rupees), name: null });

  /** How a part reads inside &: a column as its cell shows it, a worked-out number like a formula result. */
  const wordsOf = (part: Part): ((value: Value) => string) => {
    if (part.kind === "bool") fail("& takes Text, a Number or a Date, not Yes/No");
    if (part.kind === "text") return (value) => value as string;
    if (part.kind === "date") return (value) => (value === null ? "" : dayText(isoOf(value as number)));
    const format = { format: part.rupees ? "rupees" : "plain" } as const;
    const places = part.name !== null ? null : part.rupees ? 2 : 10;
    return (value) => (value === null ? "" : numberText(places === null ? (value as Exact) : rounded(value as Exact, places), format));
  };

  const FUNCTIONS = new Map<string, (args: readonly Node[]) => Part>([
    [
      "if",
      (args) => {
        if (args.length !== 3) fail("if takes a test and two results");
        const [test, yes, no] = args.map(build) as [Part, Part, Part];
        need(test, "bool", "if");
        if (yes.kind !== no.kind) fail("Both results of if must be of the same kind");
        const empty = emptyOf(yes.kind);
        // Only the branch that is taken is worked out, so an error or an empty total in the other does not count.
        const run = (at: At) => {
          const chosen = test.run(at);
          return chosen === null ? empty : (chosen ? yes : no).run(at);
        };
        return { kind: yes.kind, run, ...anyOf([test, yes, no]) };
      },
    ],
    ...(["and", "or"] as const).map((name) => {
      const made = (args: readonly Node[]): Part => {
        if (args.length === 0) fail(`${name} takes one or more tests`);
        const tests = args.map(build);
        for (const test of tests) need(test, "bool", name);
        // Every test is worked out, so an error in any of them shows. An empty answer counts as no.
        const run = (at: At) => {
          const answers = tests.map((test) => test.run(at) === true);
          return name === "and" ? !answers.includes(false) : answers.includes(true);
        };
        return { kind: "bool", run, ...anyOf(tests) };
      };
      return [name, made] as const;
    }),
    [
      "not",
      (args) => {
        if (args.length !== 1) fail("not takes one test");
        const test = build(args[0]!);
        need(test, "bool", "not");
        return { kind: "bool", run: (at) => test.run(at) !== true, ...anyOf([test]) };
      },
    ],
    [
      "empty",
      (args) => {
        if (args.length !== 1) fail("empty takes one value");
        const part = build(args[0]!);
        const run = (at: At) => {
          const value = part.run(at);
          return value === null || value === "";
        };
        return { kind: "bool", run, ...anyOf([part]) };
      },
    ],
    [
      "round",
      (args) => {
        const places = args[1]?.op === "number" && args[1].value.d === 1n && args[1].value.n >= 0n && args[1].value.n <= 10n ? Number(args[1].value.n) : null;
        // Typed, so a huge one is refused here and never becomes a power of ten.
        if (args.length !== 2 || places === null) return fail("round takes a typed whole number of places, from 0 to 10");
        const part = numbers(args[0]!, "round");
        const run = (at: At) => {
          const value = part.run(at);
          return value === null ? null : rounded(value, places);
        };
        return { ...part, run, name: null };
      },
    ],
    [
      "today",
      (args) => {
        if (args.length !== 0) fail("today takes nothing");
        return { kind: "date", run: (at) => at.today, column: false, rupees: false, name: null };
      },
    ],
    [
      "sum",
      (args) => {
        const [of] = args;
        if (args.length !== 1 || of?.op !== "ref" || of.link === null) return fail("sum takes a link and a column, like sum([Jobs].[Amount])");
        const { side, column, kind, rupees, read } = across(of);
        need({ kind, name: nameOf(column) }, "number", "sum");
        const run = (at: At) => {
          const rows = linked(at, side);
          let sum = ZERO;
          let empty: Set<string> | null = null;
          for (const row of rows) {
            const value = read(row, at) as Exact | null;
            if (value === null) (empty ??= new Set()).add(row.id);
            else sum = held(plus(sum, value));
          }
          if (rows.length > 0) skip(at, `${at.row.id}\n${side.id}`, side.id, empty ?? NO_ROWS, rows.length);
          return sum;
        };
        return { kind: "number", run, column: true, rupees, name: null };
      },
    ],
    [
      "count",
      (args) => {
        const [of] = args;
        if (args.length !== 1 || of?.op !== "ref" || of.link !== null) return fail("count takes a link, like count([Jobs])");
        const known = columnOf(pages, database, of.column);
        if (known && known.type !== "relation") fail("count takes a link, like count([Jobs])");
        const side = linkOf(of.column);
        // Only the rows that are there: one in the trash is not counted, and is no error here.
        return { kind: "number", run: (at) => ({ n: BigInt(linkedRows(pages, at.row, side).alive.length), d: 1n }), column: true, rupees: false, name: null };
      },
    ],
  ]);

  const build = (node: Node): Part => {
    switch (node.op) {
      case "number":
      case "text": {
        const { value } = node;
        return { kind: node.op, run: () => value, column: false, rupees: false, name: null };
      }
      case "ref": {
        if (node.link !== null) {
          const { side, column, kind, rupees, read } = across(node);
          const empty = emptyOf(kind);
          const run = (at: At) => {
            const rows = linked(at, side);
            if (rows.length > 1) fail(`${rows.length} linked rows, use sum`);
            return rows.length === 0 ? empty : read(rows[0]!, at);
          };
          return { kind, run, column: true, rupees, name: nameOf(column) };
        }
        const column = columnOf(pages, database, node.column) ?? missing(database, node.column);
        const { kind, rupees, read } = reader(database, column);
        return { kind, run: (at) => read(at.row, at), column: true, rupees, name: nameOf(column) };
      }
      case "minus": {
        const part = numbers(node.of, "-");
        const run = (at: At) => {
          const value = part.run(at);
          return value === null ? null : negate(value);
        };
        return { ...part, run, name: null };
      }
      case "percent": {
        const part = numbers(node.of, "%");
        const hundredth = held({ n: 1n, d: 100n ** BigInt(node.count) });
        const run = (at: At) => {
          const value = part.run(at);
          return value === null ? null : held(times(value, hundredth));
        };
        return { ...part, run, name: null };
      }
      case "add": {
        const parts = node.parts.map((each) => build(each.of));
        const first = parts[0]!;
        if (first.kind !== "date") need(first, "number", node.parts[1]!.minus ? "-" : "+");
        // The kinds are settled here, from the left: number ± number, date ± days, days + date, date − date.
        let kind = first.kind;
        const steps = parts.slice(1).map((part, i) => {
          const { minus } = node.parts[i + 1]!;
          const left = kind;
          if (left === "date" && part.kind === "date" && minus) {
            kind = "number";
            return (a: Value, b: Value): Value => ({ n: BigInt((a as number) - (b as number)), d: 1n });
          }
          if (left === "number" && part.kind === "date" && !minus) {
            kind = "date";
            return (a: Value, b: Value): Value => inYears((b as number) + wholeDays(a as Exact));
          }
          need(part, "number", minus ? "-" : "+");
          if (left === "date") return (a: Value, b: Value): Value => inYears((a as number) + (minus ? -1 : 1) * wholeDays(b as Exact));
          return (a: Value, b: Value): Value => held(plus(a as Exact, minus ? negate(b as Exact) : (b as Exact)));
        });
        /**
         * One run of + and − is one step, whatever the order of its parts. Rule 4 first: an empty date
         * empties it. Then rule 1: empty numbers are 0 when a part with a column in it has a value
         * (a date counts), and the run is empty when none has.
         */
        const run = (at: At) => {
          // Every part is worked out first, so an error anywhere wins over an empty.
          const values = parts.map((part) => part.run(at));
          if (values.includes(null)) {
            if (parts.some((part, i) => values[i] === null && part.kind === "date")) return null;
            if (!parts.some((part, i) => values[i] !== null && part.column)) return null;
          }
          let value: Value = values[0] ?? ZERO;
          for (const [i, step] of steps.entries()) value = step(value, values[i + 1] ?? ZERO);
          return value;
        };
        return { kind, run, ...anyOf(parts) };
      }
      case "times": {
        const parts = node.parts.map((each) => numbers(each.of, each.over ? "/" : "*"));
        const run = (at: At) => {
          const values = parts.map((part) => part.run(at));
          // Rule 2: with an empty anywhere the result is empty, and that is settled before dividing by zero.
          if (values.includes(null)) return null;
          let value = values[0]!;
          for (let i = 1; i < values.length; i++) {
            const next = values[i]!;
            if (!node.parts[i]!.over) value = held(times(value, next));
            else if (next.n === 0n) fail("Divided by zero");
            else value = held(over(value, next));
          }
          return value;
        };
        return { kind: "number", run, ...anyOf(parts) };
      }
      case "join": {
        const parts = node.parts.map(build);
        const words = parts.map(wordsOf);
        return { kind: "text", run: (at) => parts.map((part, i) => words[i]!(part.run(at))).join(""), ...anyOf(parts) };
      }
      case "compare": {
        const [left, right] = [build(node.left), build(node.right)];
        const { sign } = node;
        if (left.kind !== right.kind) fail(`${capital(WORD[left.kind])} cannot be compared with ${WORD[right.kind]}`);
        if (left.kind === "bool" && sign !== "=" && sign !== "!=") fail("Yes/No can only be compared with = and !=");
        const order = (a: Value, b: Value): number | null => {
          if (left.kind === "number") {
            const both = beside(a as Exact | null, left.column, b as Exact | null, right.column);
            return both && compare(both[0], both[1]);
          }
          // Rule 3: an empty text is "", so text always has an answer. The same letters stored two ways are equal.
          if (left.kind === "text") {
            const [x, y] = [(a as string).normalize("NFC"), (b as string).normalize("NFC")];
            return textOrder(x, y);
          }
          // Rule 4 for dates. A yes/no that has no answer leaves the comparison without one too.
          return a === null || b === null ? null : Number(a) - Number(b);
        };
        const run = (at: At) => {
          const found = order(left.run(at), right.run(at));
          return found === null ? null : answer(sign, found);
        };
        return { kind: "bool", run, ...anyOf([left, right]) };
      }
      case "call": {
        const made = FUNCTIONS.get(node.name) ?? fail(`There is no function called ${node.name}`);
        return made(node.args);
      }
    }
  };
  return build;
};

/** "Total uses itself", "Total and Amount use each other", "A, B and C use each other". */
const circular = (names: readonly string[]) =>
  names.length === 1 ? `${names[0]} uses itself` : `${names.slice(0, -1).join(", ")} and ${names.at(-1)} use each other`;

const books = new WeakMap<readonly Page[], Book>();
/**
 * Every formula column of the notebook, checked once per page list. Columns are taken in the order they
 * use each other (found with a loop, not by calling into each other), so a long chain cannot overflow the stack.
 */
const bookOf = (pages: readonly Page[]): Book => {
  const known = books.get(pages);
  if (known) return known;
  const book: Book = { checks: new Map(), day: null, results: new Map() };
  books.set(pages, book);

  type Entry = { database: string; column: Column; uses: Set<string>; edges: string[] };
  const entries = new Map<string, Entry>();
  for (const database of databasesOf(pages))
    for (const column of columnsOf(pages, database)) {
      if (column.type !== "formula" || column.from !== undefined) continue;
      const uses = new Set<string>();
      for (const ref of refsOf(column.formula ?? "")) {
        const first = columnOf(pages, database, ref.link ?? ref.column);
        if (!first) continue;
        // The other side of a link is the main column, which lives in the other database.
        uses.add(keyOf(first.from ?? database, first.id));
        const second = ref.link !== null && first.type === "relation" ? columnOf(pages, first.target!, ref.column) : undefined;
        if (second) uses.add(keyOf(second.from ?? first.target!, second.id));
      }
      entries.set(keyOf(database, column.id), { database, column, uses, edges: [] });
    }
  for (const entry of entries.values()) for (const used of entry.uses) if (entries.has(used)) entry.edges.push(used);

  // Tarjan's strongly connected components, with its own stack. A group comes out after everything it uses.
  const groups: string[][] = [];
  const found = new Map<string, number>();
  const low = new Map<string, number>();
  const open: string[] = [];
  const isOpen = new Set<string>();
  for (const start of entries.keys()) {
    if (found.has(start)) continue;
    const walk: { key: string; next: number }[] = [{ key: start, next: 0 }];
    while (walk.length > 0) {
      const here = walk.at(-1)!;
      const { key } = here;
      if (!found.has(key)) {
        found.set(key, found.size);
        low.set(key, found.get(key)!);
        open.push(key);
        isOpen.add(key);
      }
      const { edges } = entries.get(key)!;
      if (here.next < edges.length) {
        const to = edges[here.next++]!;
        if (!found.has(to)) walk.push({ key: to, next: 0 });
        else if (isOpen.has(to)) low.set(key, Math.min(low.get(key)!, found.get(to)!));
        continue;
      }
      walk.pop();
      const above = walk.at(-1);
      if (above) low.set(above.key, Math.min(low.get(above.key)!, low.get(key)!));
      if (low.get(key) !== found.get(key)) continue;
      const group: string[] = [];
      for (let member = ""; member !== key; ) {
        member = open.pop()!;
        isOpen.delete(member);
        group.push(member);
      }
      groups.push(group);
    }
  }

  const position = new Map([...entries.keys()].map((key, i) => [key, i]));
  for (const group of groups) {
    const entry = entries.get(group[0]!)!;
    if (group.length > 1 || entry.edges.includes(group[0]!)) {
      const names = group.sort((a, b) => position.get(a)! - position.get(b)!).map((key) => nameOf(entries.get(key)!.column));
      for (const key of group) book.checks.set(key, { error: circular(names) });
      continue;
    }
    const { database, column } = entry;
    let checked: Checked;
    try {
      const read = parse(column.formula ?? "");
      const part = "error" in read ? fail(read.error) : checker(pages, book, database)(read.tree);
      const depth = 1 + Math.max(0, ...entry.edges.map((used) => (book.checks.get(used) as { depth?: number }).depth ?? 0));
      if (depth > MAX_CHAIN) fail("Too many formulas in a chain");
      // The column's own format when it has one; else rupees when a column inside is in rupees.
      const format = part.kind !== "number" ? "plain" : (column.format ?? (part.rupees ? "rupees" : "plain"));
      checked = { kind: part.kind, format, run: part.run, depth };
    } catch (thrown) {
      checked = { error: messageOf(thrown, "The formula cannot be read") };
    }
    book.checks.set(group[0]!, checked);
  }
  return book;
};

/**
 * A formula column checked as a whole, before any row: its kind and how a number is shown, or the one
 * error every cell shows. To check a formula that is not saved yet, pass a page list in which the
 * database's `schema` already has it.
 */
export const checkOf = (pages: readonly Page[], database: string, column: string): { kind: Kind; format: "plain" | "rupees" } | { error: string } => {
  const checked = bookOf(pages).checks.get(keyOf(database, column));
  if (!checked) return { error: "Not a formula" };
  return "error" in checked ? { error: checked.error } : { kind: checked.kind, format: checked.format };
};

// ── Working out a cell ───────────────────────────────────────────────────────
/**
 * One formula cell. `note` says when a total inside left empty linked rows out, "1 of 4 linked rows is
 * empty". `skipped` holds every total over linked rows that was read, per row and link, also those with no
 * empty row; that is how the count travels into formulas that use this one. Null when no total was read.
 * A number is already rounded for its format: `exact` is what other formulas and totals use, `text` what
 * is shown, `number` only for sorting.
 */
export type Result = (
  | { readonly kind: "empty" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "number"; readonly exact: Exact; readonly number: number; readonly text: string }
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "date"; readonly day: string; readonly text: string }
  | { readonly kind: "bool"; readonly yes: boolean }
) & { readonly note: string | null; readonly skipped: Skipped | null };

const errorOf = (message: string): Result => ({ kind: "error", message, note: null, skipped: null });
/** 10,00,000 crore. */
const LIMIT = 10n ** 13n;

/** Kept, because many cells may share one map. */
const notes = new WeakMap<Skipped, string | null>();
const noteOf = (all: Skipped): string | null => {
  const known = notes.get(all);
  if (known !== undefined) return known;
  // Only the links that have an empty row somewhere are told: all their linked rows, and how many of those are empty.
  const told = new Set([...all.values()].filter((each) => each.empty.size > 0).map((each) => each.link));
  let [empty, linked] = [0, 0];
  for (const each of all.values()) if (told.has(each.link)) [empty, linked] = [empty + each.empty.size, linked + each.linked];
  const note = empty > 0 ? `${empty} of ${linked} linked rows ${empty === 1 ? "is" : "are"} empty` : null;
  notes.set(all, note);
  return note;
};

const finish = (checked: Exclude<Checked, { error: string }>, value: Value, all: Skipped): Result => {
  const more = all.size > 0 ? { note: noteOf(all), skipped: all } : { note: null, skipped: null };
  if (value === null || value === "") return { kind: "empty", ...more };
  switch (checked.kind) {
    case "number": {
      // Rounded here, once per cell: Rupees to 2 decimals, Plain to 10. Only this end result is held to the limit.
      const exact = rounded(value as Exact, checked.format === "rupees" ? 2 : 10);
      if (abs(exact.n) > LIMIT * exact.d) return errorOf("Too large");
      return { kind: "number", exact, number: Number(exact.n) / Number(exact.d), text: numberText(exact, checked), ...more };
    }
    case "text":
      return { kind: "text", text: value as string, ...more };
    case "date": {
      const day = isoOf(value as number);
      return { kind: "date", day, text: dayText(day), ...more };
    }
    case "bool":
      return { kind: "bool", yes: value as boolean, ...more };
  }
};

const work = (book: Book, row: Page, column: string, today: number): Result => {
  const key = keyOf(row.id, column);
  const known = book.results.get(key);
  if (known) return known;
  const checked = row.parent === null ? undefined : book.checks.get(keyOf(row.parent, column));
  let result: Result;
  if (!checked) result = errorOf("Not a formula");
  else if ("error" in checked) result = errorOf(checked.error);
  else {
    const at: At = { row, today, skipped: NONE_SKIPPED, own: null };
    try {
      result = finish(checked, checked.run(at), at.skipped);
    } catch (thrown) {
      // Anything that is not a `Problem` would be a fault here, such as the stack running out. It is still only an error in a cell.
      result = errorOf(messageOf(thrown, "Too complicated to work out"));
    }
  }
  book.results.set(key, result);
  return result;
};

/**
 * What a formula column shows in a row. `today` is the local day as YYYY-MM-DD. Kept per page list and
 * day, so asking again costs nothing and gives the same object. Never throws.
 */
export const resultOf = (pages: readonly Page[], row: Page, column: Pick<Column, "id">, today: string): Result => {
  try {
    const book = bookOf(pages);
    if (book.day !== today) [book.day, book.results] = [today, new Map()];
    return work(book, row, column.id, dayOf(today));
  } catch (thrown) {
    return errorOf(messageOf(thrown, "Too complicated to work out"));
  }
};
