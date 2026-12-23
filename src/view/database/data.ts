import type { Cell, Column, DatabaseSchema, Page, Tab } from "../../api.ts";
import { fits, readProps, readSchema, rowsOf } from "../../pages.ts";

// Every edit sends a fresh page list, so parsed JSON is kept by its text: unchanged rows parse once.
// ponytail: cleared when it grows, not LRU; fine for a few thousand rows.
const schemas = new Map<string, DatabaseSchema | "unreadable" | null>();
const values = new Map<string, Record<string, unknown>>();

/** Null: not a database. Same object for the same text, so it can be compared by reference. */
export const schemaOf = (page: Page | null | undefined) => {
  const text = page?.schema;
  if (text == null) return null;
  let found = schemas.get(text);
  if (found === undefined) {
    if (schemas.size > 200) schemas.clear();
    schemas.set(text, (found = readSchema(text)));
  }
  return found;
};

export const valuesOf = (page: Page) => {
  const text = page.props ?? "";
  let found = values.get(text);
  if (!found) {
    if (values.size > 20_000) values.clear();
    values.set(text, (found = readProps(text)));
  }
  return found;
};

/** A row's value in a column; a value that does not fit reads as empty. */
export const cellOf = (page: Page, column: Column): Cell => {
  if (column.type === "title") return page.title;
  const value = valuesOf(page)[column.id];
  return fits(value, column) ? value : null;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12-20" → "20 Dec 2026". */
/** A local day as YYYY-MM-DD. */
export const iso = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
export const dayText = (day: string) => `${+day.slice(8)} ${MONTHS[+day.slice(5, 7) - 1]} ${day.slice(0, 4)}`;

const indian = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const plain = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 10, useGrouping: false });
export const numberText = (value: number, column: Column) =>
  column.format === "rupees" ? `₹${indian.format(value)}` : plain.format(value);

/** What a typed number means; NaN when it is not one. Empty → null. */
export const readNumber = (text: string) => {
  const bare = text.replace(/[₹,\s]/g, "");
  return bare === "" ? null : Number(bare);
};

/** A tab setting that names a column that is gone counts as none. */
export const columnIn = (schema: DatabaseSchema, id: string | null | undefined) =>
  schema.columns.find((column) => column.id === id) ?? null;

const order = (value: Cell, column: Column): string | number | null => {
  if (value === null || value === "" || (Array.isArray(value) && value.length === 0)) return null;
  if (column.type === "select" || column.type === "multi") {
    const first = Array.isArray(value) ? value[0] : value;
    return column.choices!.findIndex((choice) => choice.id === first);
  }
  if (typeof value === "boolean") return value ? 1 : 0;
  return typeof value === "number" ? value : String(value);
};

/** The column a Board groups by (a Select) or a Calendar places rows by (a Date). Null `by`: the first such column; a gone one: none. */
export const byColumn = (schema: DatabaseSchema, tab: Tab, type: "select" | "date") => {
  const column = tab.by === null ? schema.columns.find((each) => each.type === type) : columnIn(schema, tab.by);
  return column?.type === type ? column : null;
};

/** The filter's columns that are still there and still take tick boxes, with what is ticked. */
export const filtersOf = (schema: DatabaseSchema, tab: Tab) =>
  schema.columns.flatMap((column) => {
    const ticked = tab.filter[column.id];
    return ticked?.length && (column.type === "select" || column.type === "multi" || column.type === "checkbox") ? [[column, ticked] as const] : [];
  });

const passes = (page: Page, column: Column, ticked: readonly (string | boolean)[]) => {
  const value = cellOf(page, column);
  if (column.type === "checkbox") return ticked.includes(value === true);
  return Array.isArray(value) ? value.some((id) => ticked.includes(id)) : ticked.includes(value as string);
};

/** Search rows looks in the Name, Text and URL values. */
const found = (page: Page, columns: readonly Column[], query: string) =>
  columns.some((column) => {
    if (column.type !== "title" && column.type !== "text" && column.type !== "url") return false;
    const value = cellOf(page, column);
    return typeof value === "string" && value.normalize("NFC").toLowerCase().includes(query);
  });

/** The rows a tab shows, in its order: its filter, then the search, then its sort. Empty values go last either way. */
export const shownRows = (pages: readonly Page[], database: string, schema: DatabaseSchema, tab: Tab, search = ""): readonly Page[] => {
  let rows = rowsOf(pages, database);
  const filters = filtersOf(schema, tab);
  const query = search.trim().normalize("NFC").toLowerCase();
  if (filters.length || query)
    rows = rows.filter((page) => filters.every(([column, ticked]) => passes(page, column, ticked)) && (!query || found(page, schema.columns, query)));
  const column = columnIn(schema, tab.sort?.column);
  if (!column) return rows;
  const by = (page: Page) => order(cellOf(page, column), column);
  const keyed = rows.map((page) => [by(page), page] as const);
  const direction = tab.sort!.desc ? -1 : 1;
  keyed.sort(([a], [b]) => {
    if ((a === null) !== (b === null)) return a === null ? 1 : -1;
    if (a === null || b === null) return 0;
    return direction * (typeof a === "string" ? a.localeCompare(String(b)) : a - (b as number));
  });
  return keyed.map(([, page]) => page);
};
