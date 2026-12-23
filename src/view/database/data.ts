import type { Cell, Column, DatabaseSchema, Page, Tab } from "../../api.ts";
import { dayText, numberText, readNumber, total } from "../../formula.ts";
import { fits, rowsOf, schemaOf, valuesOf } from "../../pages.ts";

// Shared with the engine and the formulas, so a number reads the same wherever it is shown.
export { dayText, numberText, readNumber, schemaOf, total, valuesOf };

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
