import type { Cell, Column, DatabaseSchema, Page, Tab } from "../../api.ts";
import { checkOf, dayText, type Kind, numberText, readNumber, type Result, resultOf, total } from "../../formula.ts";
import { columnsOf, linkedRows, type Side, targetProblem } from "../../links.ts";
import { fits, isAlive, rowsOf, schemaOf, valuesOf } from "../../pages.ts";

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

const shownBefore = new Map<string, { own: readonly Side[]; sides: string; all: readonly Side[] }>();
/**
 * The columns a database shows: its own, then the other sides of links to it that are not hidden. The same array
 * while nothing about them changed, whichever page list it is asked with: thousands of rows compare it.
 */
export const shownColumns = (pages: readonly Page[], database: string, schema: DatabaseSchema): readonly Side[] => {
  const others = columnsOf(pages, database).filter((column) => column.from !== undefined && !column.hidden);
  if (others.length === 0) return schema.columns;
  const sides = JSON.stringify(others);
  const before = shownBefore.get(database);
  if (before?.own === schema.columns && before.sides === sides) return before.all;
  const all = [...schema.columns, ...others];
  shownBefore.set(database, { own: schema.columns, sides, all });
  return all;
};

/** A tab setting that names a column that is gone, or hidden, counts as none. */
export const columnIn = <C extends Column>(columns: readonly C[], id: string | null | undefined): C | null => columns.find((column) => column.id === id) ?? null;

const order = (value: Cell, column: Column): string | number | null => {
  if (value === null || value === "" || (Array.isArray(value) && value.length === 0)) return null;
  if (column.type === "select" || column.type === "multi") {
    const first = Array.isArray(value) ? value[0] : value;
    return column.choices!.findIndex((choice) => choice.id === first);
  }
  if (typeof value === "boolean") return value ? 1 : 0;
  return typeof value === "number" ? value : String(value);
};

/** How many rows hold a value in a column, rows in the trash included: with any, it cannot become a formula or a link. Null when none does. */
export const heldText = (pages: readonly Page[], database: string, column: string) => {
  const holding = pages.filter((page) => page.parent === database && page.props != null && Object.hasOwn(valuesOf(page), column));
  if (holding.length === 0) return null;
  const trashed = holding.filter((page) => !isAlive(pages, page)).length;
  const where = trashed === 0 ? "" : trashed === holding.length ? ", in the trash" : `, ${trashed} in the trash`;
  return `${holding.length === 1 ? "1 row has" : `${holding.length} rows have`} a value here${where}.`;
};

/** The schema with a column turned into a formula or a link. Ticks left from its last type are choices, not results. */
export const turnInto = ({ columns, tabs, ...rest }: DatabaseSchema, next: Column): DatabaseSchema => {
  const clean = <T extends Tab>(tab: T): T => ({ ...tab, filter: Object.fromEntries(Object.entries(tab.filter).filter(([each]) => each !== next.id)) });
  return { ...rest, columns: columns.map((each) => (each.id === next.id ? next : each)), tabs: { table: clean(tabs.table), board: clean(tabs.board), calendar: clean(tabs.calendar) } };
};

const WIDTHS: Record<Column["type"], number | null> = { title: null, text: 180, url: 180, number: 128, select: 118, multi: 170, date: 126, checkbox: 96, relation: 170, formula: 128 };
/** How narrow and how wide a column can be. The Name column takes all the room that is left, so in a wide window it starts far wider than the others may get. */
export const widthLimits = (type: Column["type"]) => (type === "title" ? { min: 140, max: 4000 } : { min: 80, max: 800 });
export const fitWidth = (type: Column["type"], width: number) => {
  const { min, max } = widthLimits(type);
  return Math.round(Math.min(max, Math.max(min, width)));
};
/** Column widths by id. Null: the normal width. */
export type Widths = Readonly<Record<string, number | null>>;
/** The width of each column. Null: the Name column takes the room that is left. */
export const widthsOf = (columns: readonly Column[], widths: Widths = {}) =>
  columns.map(({ id, type }) => {
    const own = widths[id] ?? null;
    return own === null ? WIDTHS[type] : fitWidth(type, own);
  });

/** The column a Board groups by (a Select) or a Calendar places rows by (a Date). Null `by`: the first such column; a gone one: none. */
export const byColumn = (schema: DatabaseSchema, tab: Tab, type: "select" | "date") => {
  const column = tab.by === null ? schema.columns.find((each) => each.type === type) : columnIn(schema.columns, tab.by);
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
/** Whether two results look the same. Every edit makes new ones, also for rows it did not touch. */
export const sameResult = (a: Result, b: Result) => a === b || (a.kind === b.kind && a.note === b.note && resultText(a) === resultText(b));
export const sameResults = (a: readonly Result[], b: readonly Result[]) => a === b || (a.length === b.length && a.every((each, i) => sameResult(each, b[i]!)));

/** What a cell shows of its links: the first names, how many there are, and why there are none to show. */
export type Links = { names: readonly string[]; count: number; problem: string | null };
/** More would not fit in a cell. */
const NAMES = 2;
const NO_LINKS: ReadonlyMap<string, Links> = new Map();
/** What a row's link cells show, by column id. */
export const linksOf = (pages: readonly Page[], row: Page, columns: readonly Side[]): ReadonlyMap<string, Links> => {
  let found: Map<string, Links> | null = null;
  for (const column of columns) {
    if (column.type !== "relation") continue;
    const { alive } = linkedRows(pages, row, column);
    const names = alive.slice(0, NAMES).map((page) => page.title || "Untitled");
    (found ??= new Map()).set(column.id, { names, count: alive.length, problem: targetProblem(pages, column.target) });
  }
  return found ?? NO_LINKS;
};
export const sameLink = (a: Links, b: Links) => a.count === b.count && a.problem === b.problem && a.names.every((name, i) => name === b.names[i]);
/** Whether the link cells of a row look the same. A linked row may have been renamed or deleted, which the row itself does not tell. */
export const sameLinks = (a: ReadonlyMap<string, Links>, b: ReadonlyMap<string, Links>) => {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const [column, links] of a) {
    const other = b.get(column);
    if (!other || !sameLink(links, other)) return false;
  }
  return true;
};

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

/** Search rows looks in the Name, Text and URL values, in text results, and in the names of all linked rows. */
const found = (pages: readonly Page[], page: Page, columns: readonly Side[], query: string, today: string) => {
  const has = (text: string) => text.normalize("NFC").toLowerCase().includes(query);
  return columns.some((column) => {
    if (column.type === "relation") return linkedRows(pages, page, column).alive.some((each) => has(each.title));
    if (column.type !== "title" && column.type !== "text" && column.type !== "url" && column.type !== "formula") return false;
    const result = column.type === "formula" ? resultOf(pages, page, column, today) : null;
    const value = result ? result.kind === "text" && result.text : cellOf(page, column);
    return typeof value === "string" && has(value);
  });
};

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
  const columns = shownColumns(pages, database, schema);
  const query = search.trim().normalize("NFC").toLowerCase();
  if (filters.length || query)
    rows = rows.filter((page) => filters.every(([column, ticked]) => passes(pages, page, column, ticked, today)) && (!query || found(pages, page, columns, query, today)));
  const column = columnIn(columns, tab.sort?.column);
  if (!column) return rows;
  const by = (page: Page) => {
    if (column.type === "relation") return linksOf(pages, page, [column]).get(column.id)!.names[0] ?? null;
    return column.type === "formula" ? orderOf(resultOf(pages, page, column, today)) : order(cellOf(page, column), column);
  };
  const keyed = rows.map((page) => [by(page), page] as const);
  const direction = tab.sort!.desc ? -1 : 1;
  keyed.sort(([a], [b]) => {
    if ((a === null) !== (b === null)) return a === null ? 1 : -1;
    if (a === null || b === null) return 0;
    return direction * (typeof a === "string" ? a.localeCompare(String(b)) : a - (b as number));
  });
  return keyed.map(([, page]) => page);
};
