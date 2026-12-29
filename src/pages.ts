/** The page tree, shared by the engine and the UI. Pages come as one flat list. */
import { Option, Schema } from "effect";
import { type Cell, type Choice, COLOURS, type Column, DatabaseSchema } from "./api.ts";

export const PAGE_ICONS = {
  doc: "Page",
  sun: "Sun",
  book: "Book",
  list: "List",
  box: "Box",
  table: "Table",
  truck: "Truck",
  mark: "Bookmark",
  pencil: "Pencil",
  cal: "Calendar",
  person: "Person",
  home: "Home",
} as const;
export type PageIcon = keyof typeof PAGE_ICONS;
/** What a folder can have: any page icon, or the plain folder it starts with. */
export const FOLDER_ICONS = { folder: "Folder", ...PAGE_ICONS } as const;

export const COVERS = {
  green: { label: "Bottle green", color: "#2f6150" },
  slate: { label: "Slate", color: "#62727e" },
  blue: { label: "Pale blue", color: "#a9c0d0" },
  sand: { label: "Sand", color: "#d3c8ae" },
  plum: { label: "Plum", color: "#6d586b" },
} as const;
export type Cover = keyof typeof COVERS;

export type PageNode = {
  id: string;
  parent: string | null;
  position: number;
  createdAt: number;
  deletedAt: number | null;
  props?: string | null;
  schema?: string | null;
};

type Index = {
  byId: Map<string, PageNode>;
  alive: Map<string, boolean>;
  children: Map<string | null, PageNode[]>;
  rows: Map<string | null, PageNode[]>;
};

/** Worked out once per page list. A list is never changed in place: every change makes a new one. */
const indexes = new WeakMap<readonly PageNode[], Index>();
const indexOf = (pages: readonly PageNode[]): Index => {
  const known = indexes.get(pages);
  if (known) return known;
  const byId = new Map(pages.map((page) => [page.id, page]));
  const alive = new Map<string, boolean>();
  const children = new Map<string | null, PageNode[]>();
  const rows = new Map<string | null, PageNode[]>();
  for (const page of pages) {
    // Up to a page whose answer is known, then back down. Deep nesting must not overflow the stack.
    const path: PageNode[] = [];
    let at: PageNode | undefined = page;
    while (at && !alive.has(at.id)) {
      alive.set(at.id, at.deletedAt === null);
      path.push(at);
      at = at.parent === null ? undefined : byId.get(at.parent);
    }
    let above = at ? alive.get(at.id)! : true;
    for (const each of path.reverse()) alive.set(each.id, (above &&= each.deletedAt === null));

    if (page.deletedAt !== null) continue;
    const list = isRow(byId, page) ? rows : children;
    const beside = list.get(page.parent);
    if (beside) beside.push(page);
    else list.set(page.parent, [page]);
  }
  for (const list of [children, rows])
    for (const beside of list.values()) beside.sort((a, b) => a.position - b.position || a.createdAt - b.createdAt);
  const index = { byId, alive, children, rows };
  indexes.set(pages, index);
  return index;
};

/** A row: a page with values, inside a database. A database is a page with a `schema`. */
const isRow = (byId: Map<string, PageNode>, page: PageNode) =>
  page.props != null && page.parent !== null && byId.get(page.parent)?.schema != null;

export const pageById = <P extends PageNode>(pages: readonly P[], id: string | null): P | undefined =>
  id === null ? undefined : (indexOf(pages).byId.get(id) as P | undefined);

/** From the direct parent up to the top-level page. */
export const ancestorsOf = <P extends PageNode>(pages: readonly P[], page: P): P[] => {
  const found = new Set<P>();
  for (let at = pageById(pages, page.parent); at && at.id !== page.id && !found.has(at); at = pageById(pages, at.parent)) found.add(at);
  return [...found];
};

/**
 * Only the page the user deleted carries a delete time; its subpages are in the trash because it is.
 * That way restoring it brings back exactly what went with it, not what was deleted before.
 */
export const isAlive = (pages: readonly PageNode[], page: PageNode) => indexOf(pages).alive.get(page.id) === true;

/** The subpages directly inside, in order, without the ones deleted on their own. Never database rows. */
export const childrenOf = <P extends PageNode>(pages: readonly P[], parent: string | null): readonly P[] =>
  (indexOf(pages).children.get(parent) ?? []) as P[];

/** A database's rows in creation order (new ones go last), without the ones deleted on their own. */
export const rowsOf = <P extends PageNode>(pages: readonly P[], database: string): readonly P[] =>
  (indexOf(pages).rows.get(database) ?? []) as P[];

/** All subpages and rows at every depth that go along when `id` is deleted. Ones deleted on their own do not. */
export const insideOf = <P extends PageNode>(pages: readonly P[], id: string): P[] => {
  const found = new Set([...childrenOf(pages, id), ...rowsOf(pages, id)]);
  for (const page of found) for (const each of [...childrenOf(pages, page.id), ...rowsOf(pages, page.id)]) found.add(each); // Also visits what it adds.
  return [...found];
};

/** True when some page is inside itself, so that it can never be reached from the top. */
export const hasLoop = (pages: readonly PageNode[]): boolean => {
  const walkOf = new Map<string, PageNode>();
  for (const page of pages) {
    let at: PageNode | undefined = page;
    for (; at && !walkOf.has(at.id); at = pageById(pages, at.parent)) walkOf.set(at.id, page);
    if (at && walkOf.get(at.id) === page) return true;
  }
  return false;
};

/** The JSON in `props` and `schema` carries its own format number, so it can change without SQL. */
const JSON_FORMAT = 1;
type Json = Record<string, unknown>;
const readJson = (text: string): Json | undefined => {
  try {
    const json: unknown = JSON.parse(text);
    if (typeof json === "object" && json !== null && !Array.isArray(json) && (json as Json).v === JSON_FORMAT) return json as Json;
  } catch {}
  return undefined;
};

/** A row's values by column id. Missing or unreadable values read as empty cells, never as an error. */
export const readProps = (text: string | null | undefined): Json => {
  const values = text == null ? undefined : readJson(text)?.values;
  return typeof values === "object" && values !== null && !Array.isArray(values) ? (values as Json) : {};
};
/** False for values this app cannot read: a newer format, or text that is not whole. `readProps` shows those as empty, which must never be saved back. */
export const canReadProps = (text: string) => {
  const values = readJson(text)?.values;
  return typeof values === "object" && values !== null && !Array.isArray(values);
};
export const writeProps = (values: Json) => JSON.stringify({ v: JSON_FORMAT, values });
/** A row's values with one cell changed; null empties it. The engine saves these and the view shows them meanwhile. */
export const withCell = (text: string | null | undefined, column: string, value: Cell): Json => {
  const values = { ...readProps(text), [column]: value };
  if (value === null) delete values[column];
  return values;
};
/**
 * A row's values with one link added or taken away, all others kept, also ones that cannot be seen. For the engine
 * and the view, like `withCell`. Null when the values or the links cannot be read: then nothing may be written.
 */
export const withLink = (text: string | null | undefined, column: string, other: string, on: boolean): Json | null => {
  if (text == null || !canReadProps(text)) return null;
  const values = readProps(text);
  const stored = values[column] ?? [];
  if (!Array.isArray(stored) || !stored.every((each) => typeof each === "string")) return null;
  if (stored.includes(other) === on) return values;
  const next = on ? [...stored, other] : stored.filter((each) => each !== other);
  const { [column]: _, ...rest } = values;
  return next.length > 0 ? { ...values, [column]: next } : rest;
};

// Every edit sends a fresh page list, so parsed JSON is kept by its text: unchanged rows parse once.
// ponytail: cleared when it grows, not LRU; fine for a few thousand rows.
const values = new Map<string, Json>();
/** `readProps` of a row, kept by its text. Never change what it returns. */
export const valuesOf = (page: PageNode): Json => {
  const text = page.props ?? "";
  let found = values.get(text);
  if (!found) {
    if (values.size > 20_000) values.clear();
    values.set(text, (found = readProps(text)));
  }
  return found;
};

/** Why a schema cannot be used, or null when it can. */
export const schemaProblem = ({ columns }: DatabaseSchema) => {
  if (columns.filter((column) => column.type === "title").length !== 1) return "a database has exactly one Name column.";
  if (new Set(columns.map((column) => column.id)).size !== columns.length) return "two columns have the same id.";
  for (const { choices = [] } of columns)
    if (new Set(choices.map((choice) => choice.id)).size !== choices.length) return "two choices have the same id.";
  // Only that the keys are there. What a formula says is checked when it is worked out, so no text can make a database unreadable.
  for (const column of columns) {
    if (column.type === "relation" && (column.target === undefined || column.back === undefined)) return "a link column needs its database.";
    if (column.type === "formula" && column.formula === undefined) return "a formula column needs its formula.";
  }
  return null;
};
const decodeSchema = Schema.decodeUnknownOption(DatabaseSchema);

/** Null: not a database. "unreadable": a database that cannot be shown. Never throws. */
export const readSchema = (text: string | null | undefined): DatabaseSchema | null | "unreadable" => {
  if (text == null) return null;
  const json = readJson(text);
  const schema = json && Option.getOrUndefined(decodeSchema(json));
  return schema && schemaProblem(schema) === null ? schema : "unreadable";
};
export const writeSchema = (schema: DatabaseSchema) => JSON.stringify({ ...schema, v: JSON_FORMAT });

const schemas = new Map<string, DatabaseSchema | "unreadable">();
/** `readSchema` of a page, kept by its text: the same object for the same text, so it can be compared by reference. */
export const schemaOf = (page: PageNode | null | undefined) => {
  const text = page?.schema;
  if (text == null) return null;
  let found = schemas.get(text);
  if (found === undefined) {
    if (schemas.size > 200) schemas.clear();
    schemas.set(text, (found = readSchema(text) as DatabaseSchema | "unreadable"));
  }
  return found;
};

const id = () => crypto.randomUUID();
const tab = () => ({ filter: {}, sort: null, by: null });
/** A new database: Name, Status (To do, Doing, Done) and Date. */
export const newSchema = (): DatabaseSchema => ({
  columns: [
    { id: id(), name: "Name", type: "title" },
    {
      id: id(),
      name: "Status",
      type: "select",
      choices: [
        { id: id(), label: "To do", colour: "grey" },
        { id: id(), label: "Doing", colour: "blue" },
        { id: id(), label: "Done", colour: "green" },
      ],
    },
    { id: id(), name: "Date", type: "date" },
  ],
  tabs: { table: tab(), board: tab(), calendar: tab() },
});

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (text: string) => DAY.test(text) && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text);
const hasChoice = (column: Column, id: unknown) => column.choices?.some((choice) => choice.id === id) === true;

/** Whether a stored value can be shown in `column`. Anything else shows as an empty cell. */
export const fits = (value: unknown, column: Column): value is Exclude<Cell, null> => {
  switch (column.type) {
    case "title":
      return false;
    case "text":
    case "url":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "date":
      return typeof value === "string" && isDay(value);
    case "checkbox":
      return typeof value === "boolean";
    case "select":
      return hasChoice(column, value);
    case "multi":
      return Array.isArray(value) && value.every((each) => hasChoice(column, each));
    case "relation":
      // Row ids. Whether each row is still there is asked when the links are read.
      return Array.isArray(value) && value.every((each) => typeof each === "string");
    case "formula":
      return false; // Worked out, never stored.
  }
};

/** A value as words: choice labels for Select columns. None for a Checkbox, or a value that does not fit. */
export const wordsOf = (value: unknown, column: Column): string[] => {
  // Links are row ids, not words, so search leaves them out.
  if (column.type === "relation" || !fits(value, column) || typeof value === "boolean") return [];
  const ids = column.type === "select" ? [value] : column.type === "multi" ? (value as string[]) : null;
  if (ids) return ids.flatMap((each) => column.choices!.filter((choice) => choice.id === each).map((choice) => choice.label));
  return [String(value)].filter((word) => word.trim() !== "");
};

const choiceFor = (column: Column, label: string) =>
  column.choices?.find((choice) => choice.label.trim().toLowerCase() === label.trim().toLowerCase())?.id;

/** Choices for words a Select column does not have yet, so a Text column turned Select keeps its values. */
export const addChoices = (column: Column, words: Iterable<string>): Column => {
  if (column.type !== "select" && column.type !== "multi") return column;
  const choices: Choice[] = [...(column.choices ?? [])];
  for (const word of words) {
    const label = word.trim();
    if (label === "" || choiceFor({ ...column, choices }, label)) continue;
    choices.push({ id: id(), label, colour: COLOURS[choices.length % COLOURS.length]! });
  }
  return { ...column, choices };
};

/** Links and formulas: their values are never typed in, and never turn into another type. */
const isWorkedOut = (column: Column) => column.type === "relation" || column.type === "formula";

/** A value written under `from`, as it fits `to`; undefined when it does not. `to` needs its choices already. */
export const convert = (value: unknown, from: Column, to: Column): Exclude<Cell, null> | undefined => {
  if (isWorkedOut(from) || isWorkedOut(to) || !fits(value, from)) return undefined;
  if (from.type === to.type && fits(value, to)) return value;
  const words = wordsOf(value, from);
  const [only] = words.length === 1 ? words : [];
  switch (to.type) {
    case "title":
    case "checkbox":
    case "relation":
    case "formula":
      return undefined;
    case "text":
    case "url":
      return words.length > 0 ? words.join(", ") : undefined;
    case "number": {
      const number = only?.trim() ? Number(only.replace(/,/g, "")) : Number.NaN;
      return Number.isFinite(number) ? number : undefined;
    }
    case "date":
      return only !== undefined && isDay(only.trim()) ? only.trim() : undefined;
    case "select":
    case "multi": {
      // Between Select columns the same choice ids carry over; from anything else, labels are matched.
      const choices = from.type === "select" ? [value as string] : from.type === "multi" ? (value as string[]) : words.map((word) => choiceFor(to, word));
      const kept = [...new Set(choices.filter((each) => hasChoice(to, each)))] as string[];
      if (kept.length === 0) return undefined;
      return to.type === "select" ? kept[0] : kept;
    }
  }
};
