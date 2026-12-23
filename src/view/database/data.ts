import type { Cell, Column, DatabaseSchema, Page, Tab } from "../../api.ts";
import { checkOf, dayText, type Kind, numberText, readNumber, type Result, resultOf, total } from "../../formula.ts";
import { fits, rowsOf, schemaOf, valuesOf } from "../../pages.ts";

// Shared with the engine and the formulas, so a number reads the same wherever it is shown.
export { checkOf, dayText, numberText, readNumber, resultOf, schemaOf, total, valuesOf };

/** A row's value in a column; a value that does not fit reads as empty. */
export const cellOf = (page: Page, column: Column): Cell => {
  if (column.type === "title") return page.title;
  const value = valuesOf(page)[column.id];
  return fits(value, column) ? value : null;
};

/** A local day as YYYY-MM-DD. */
export const iso = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** A tab setting that names a column that is gone counts as none. */
export const columnIn = (schema: DatabaseSchema, id: string | null | undefined) =>
  schema.columns.find((column) => column.id === id) ?? null;

const order = (value: Cell, column: Column): string | number | null => {
  // Links hold row ids, which are no order to sort by.
  if (value === null || value === "" || column.type === "relation" || (Array.isArray(value) && value.length === 0)) return null;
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

/** A formula column's kind of result, or null when the whole column has an error or it is no formula. */
export const kindOf = (pages: readonly Page[], database: string, column: Column): Kind | null => {
  if (column.type !== "formula") return null;
  const check = checkOf(pages, database, column.id);
  return "error" in check ? null : check.kind;
};
/** Numbers stand right and get a sum. A broken formula keeps its place: only a number result is saved with a format. */
export const isNumeric = (pages: readonly Page[], database: string, column: Column) =>
  column.type === "number" || (column.type === "formula" && (kindOf(pages, database, column) ?? (column.format && "number")) === "number");

/** What a cell shows for a result. */
export const resultText = (result: Result) =>
  result.kind === "empty" ? "" : result.kind === "error" ? result.message : result.kind === "bool" ? (result.yes ? "Yes" : "No") : result.text;
const NO_RESULTS: readonly Result[] = [];
/** A row's results, in the order of the formula columns given. */
export const resultsOf = (pages: readonly Page[], row: Page, formulas: readonly Column[], today: string): readonly Result[] =>
  formulas.length ? formulas.map((column) => resultOf(pages, row, column, today)) : NO_RESULTS;
/** Whether two lists of results look the same. Every edit makes new ones, also for rows it did not touch. */
export const sameResults = (a: readonly Result[], b: readonly Result[]) =>
  a === b || (a.length === b.length && a.every((each, i) => each.kind === b[i]!.kind && each.note === b[i]!.note && resultText(each) === resultText(b[i]!)));

/** The filter's columns that are still there and still take tick boxes, with what is ticked. Ticks a formula's kind cannot have count as none. */
export const filtersOf = (pages: readonly Page[], database: string, schema: DatabaseSchema, tab: Tab) =>
  schema.columns.flatMap((column) => {
    let ticked = tab.filter[column.id] ?? [];
    if (column.type === "formula") {
      const kind = kindOf(pages, database, column);
      ticked = ticked.filter((each) => (kind === "text" && typeof each === "string") || (kind === "bool" && typeof each === "boolean"));
    } else if (column.type !== "select" && column.type !== "multi" && column.type !== "checkbox") return [];
    return ticked.length ? [[column, ticked] as const] : [];
  });

const passes = (pages: readonly Page[], page: Page, column: Column, ticked: readonly (string | boolean)[], today: string) => {
  if (column.type === "formula") {
    const result = resultOf(pages, page, column, today);
    return result.kind === "bool" ? ticked.includes(result.yes) : result.kind === "text" && ticked.includes(result.text);
  }
  const value = cellOf(page, column);
  if (column.type === "checkbox") return ticked.includes(value === true);
  return Array.isArray(value) ? value.some((id) => ticked.includes(id)) : ticked.includes(value as string);
};

/** Search rows looks in the Name, Text and URL values, and in text results. */
const found = (pages: readonly Page[], page: Page, columns: readonly Column[], query: string, today: string) =>
  columns.some((column) => {
    if (column.type !== "title" && column.type !== "text" && column.type !== "url" && column.type !== "formula") return false;
    const result = column.type === "formula" ? resultOf(pages, page, column, today) : null;
    const value = result ? result.kind === "text" && result.text : cellOf(page, column);
    return typeof value === "string" && value.normalize("NFC").toLowerCase().includes(query);
  });

const orderOf = (result: Result): string | number | null => {
  switch (result.kind) {
    case "number":
      return result.number;
    case "text":
      return result.text;
    case "date":
      return result.day;
    case "bool":
      return result.yes ? 1 : 0;
    default:
      return null;
  }
};

/** The rows a tab shows, in its order: its filter, then the search, then its sort. Empty values and errors go last either way. */
export const shownRows = (pages: readonly Page[], database: string, schema: DatabaseSchema, tab: Tab, today: string, search = ""): readonly Page[] => {
  let rows = rowsOf(pages, database);
  const filters = filtersOf(pages, database, schema, tab);
  const query = search.trim().normalize("NFC").toLowerCase();
  if (filters.length || query)
    rows = rows.filter((page) => filters.every(([column, ticked]) => passes(pages, page, column, ticked, today)) && (!query || found(pages, page, schema.columns, query, today)));
  const column = columnIn(schema, tab.sort?.column);
  if (!column) return rows;
  const by = (page: Page) => (column.type === "formula" ? orderOf(resultOf(pages, page, column, today)) : order(cellOf(page, column), column));
  const keyed = rows.map((page) => [by(page), page] as const);
  const direction = tab.sort!.desc ? -1 : 1;
  keyed.sort(([a], [b]) => {
    if ((a === null) !== (b === null)) return a === null ? 1 : -1;
    if (a === null || b === null) return 0;
    return direction * (typeof a === "string" ? a.localeCompare(String(b)) : a - (b as number));
  });
  return keyed.map(([, page]) => page);
};
