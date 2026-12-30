import { expect, test } from "bun:test";
import type { Column, DatabaseSchema, Page, Tab } from "../../api.ts";
import { readSchema, schemaOf, valuesOf, writeProps, writeSchema } from "../../pages.ts";
import { columnIn, filtersOf, linksOf, resultOf, sameLinks, sameResults, shownColumns, shownRows, turnInto, widthsOf } from "./data.ts";

const TODAY = "2026-12-23";
const none: Tab = { filter: {}, sort: null, by: null };
const formula = (id: string, stored: string): Column => ({ id, name: id, type: "formula", formula: stored });
const schema: DatabaseSchema = {
  columns: [
    { id: "name", name: "Name", type: "title" },
    { id: "qty", name: "Qty", type: "number" },
    formula("size", 'if({qty} > 2, "Big", if({qty} > 0, "Small", ""))'),
    formula("big", "{qty} > 2"),
    formula("share", "12 / {qty}"),
    formula("due", "today() + {qty}"),
    formula("broken", "{gone} + 1"),
    { id: "note", name: "Note", type: "text" },
  ],
  tabs: { table: none, board: none, calendar: none },
};
const page = (id: string, more: Partial<Page>): Page => ({
  id, title: id, parent: null, position: 0, icon: "doc", cover: null, favorite: false, createdAt: 0, updatedAt: 0, deletedAt: null, kind: "page", ...more,
});
const rowOf = (id: string, position: number, qty: number | null) => page(id, { parent: "db", position, props: writeProps(qty === null ? {} : { qty }) });
const withRows = (...rows: Page[]) => [page("db", { schema: writeSchema(schema) }), ...rows];
/** 12 / 0 is an error, and d has no quantity. */
const pages = withRows(rowOf("a", 1, 3), rowOf("b", 2, 0), rowOf("c", 3, 1), rowOf("d", 4, null), rowOf("e", 5, 4));
const ids = (tab: Partial<Tab>, search?: string) => shownRows(pages, "db", schema, { ...none, ...tab }, TODAY, search).map((row) => row.id).join("");

test("results are the same when they look the same, whichever page list they are from", () => {
  const results = (qty: number | null) => {
    const list = withRows(rowOf("a", 1, qty));
    return ["size", "big", "share", "due"].map((id) => resultOf(list, list[1]!, { id }, TODAY));
  };
  expect(sameResults(results(3), results(3))).toBe(true);
  expect(sameResults([], [])).toBe(true);
  expect(sameResults(results(3), results(4))).toBe(false); // Another number and another day, the same text and yes.
  expect(sameResults(results(3), results(3).slice(1))).toBe(false);
  for (const [i, [was, now]] of ([[3, 1], [3, 1], [3, 4], [3, 4]] as const).entries()) expect(sameResults([results(was)[i]!], [results(now)[i]!])).toBe(false);
  const [text] = results(3);
  expect(sameResults([text!], [{ ...text!, note: "1 of 2 linked rows is empty" } as typeof text & object])).toBe(false);
  // The same words, but red.
  expect(sameResults([{ kind: "error", message: "Big", note: text!.note } as typeof text & object], [text!])).toBe(false);
});

test("a filter counts only while its column can have the ticked values", () => {
  const filter = { size: ["Big", true], big: [true, "Big"], share: ["4"], due: [true], broken: ["x"], note: ["x"], gone: ["x"] };
  expect(filtersOf(pages, "db", schema, { ...none, filter }).map(([column, ticked]) => [column.id, ticked])).toEqual([
    ["size", ["Big"]],
    ["big", [true]],
  ]);
  expect(ids({ filter: { size: [true], broken: ["x"] } })).toBe("abcde");
});

test("rows are filtered, sorted and searched by what formulas give", () => {
  expect(ids({ filter: { size: ["Big"] } })).toBe("ae");
  expect(ids({ filter: { size: ["Big", "Small"], big: [false] } })).toBe("c");
  // By the number, not its text (12 comes after 4). Errors and empty results are last both ways.
  expect(ids({ sort: { column: "share", desc: false } })).toBe("eacbd");
  expect(ids({ sort: { column: "share", desc: true } })).toBe("caebd");
  expect(ids({ sort: { column: "due", desc: true } }).slice(0, 4)).toBe("eacb");
  expect(ids({}, " BIG ")).toBe("ae");
  expect(ids({}, "zero")).toBe(""); // The words of an error are not found.
  expect(ids({ filter: { big: [true] }, sort: { column: "share", desc: false } }, "big")).toBe("ea");
});

test("column widths are kept with the schema, through a change into a formula, and kept in bounds", () => {
  const widths = { qty: 200, note: 1e9, side: 90 };
  expect(readSchema(writeSchema({ ...schema, widths }))).toEqual({ ...schema, widths });
  expect(readSchema(writeSchema(schema))).toEqual(schema); // As written before there were widths.
  expect(turnInto({ ...schema, widths }, formula("note", "1")).widths).toEqual(widths);
  expect(turnInto(schema, formula("note", "1"))).not.toHaveProperty("widths");
  const at = (widths?: Record<string, number | null>) => widthsOf([schema.columns[0]!, schema.columns[1]!, schema.columns.at(-1)!], widths);
  expect(at()).toEqual([null, 128, 180]);
  expect(at({ name: null, qty: null, note: 90 })).toEqual([null, 128, 90]);
  expect(at({ name: -5, qty: 0.4, note: 1e9 })).toEqual([140, 80, 800]);
});

/** Jobs with a link to Customers. `back` is the name of the other side; `more` changes the Customers page. */
const linked = (back: string | null, { names = {}, more = {}, jobs = {} }: { names?: Record<string, string>; more?: Partial<Page>; jobs?: Partial<Page> } = {}) => {
  const link: Column = { id: "cust", name: "Customer", type: "relation", target: "customers", back };
  const base = (columns: Column[]) => writeSchema({ columns: [{ id: "name", name: "Name", type: "title" }, ...columns], tabs: { table: none, board: none, calendar: none } });
  const job = (id: string, position: number, cust: string[]) => page(id, { parent: "jobs", position, title: names[id] ?? id, props: writeProps(cust.length ? { cust } : {}) });
  const customer = (id: string, position: number) => page(id, { parent: "customers", position, title: names[id] ?? id, props: writeProps({}) });
  return [
    page("customers", { schema: base([]), ...more }), page("jobs", { schema: base([link]), ...jobs }),
    customer("asha", 1), customer("bilal", 2), customer("chand", 3), customer("dev", 4),
    job("j1", 1, ["chand", "bilal", "asha"]), job("j2", 2, ["bilal"]), job("j3", 3, []), job("j4", 4, ["gone"]),
  ];
};
const schemaIn = (list: Page[], id: string) => schemaOf(list.find((each) => each.id === id)) as DatabaseSchema;
const columnsIn = (list: Page[], id: string) => shownColumns(list, id, schemaIn(list, id));
const linksIn = (list: Page[], database: string, row: string) => linksOf(list, list.find((each) => each.id === row)!, columnsIn(list, database));
const orderIn = (list: Page[], database: string, tab: Partial<Tab>, search?: string) => shownRows(list, database, schemaIn(list, database), { ...none, ...tab }, TODAY, search).map((row) => row.id);

test("a database shows its own columns, then the other sides, as the same array until they change", () => {
  const list = linked("Jobs");
  const columns = columnsIn(list, "customers");
  expect(columns.map((column) => [column.name, column.from])).toEqual([["Name", undefined], ["Jobs", "jobs"]]);
  expect(columnsIn(linked("Jobs", { names: { asha: "Asha K" } }), "customers")).toBe(columns);
  expect(columnsIn(linked("Orders"), "customers").at(-1)!.name).toBe("Orders");
  expect(columnsIn(list, "jobs")).toBe(schemaIn(list, "jobs").columns);
  for (const hidden of [linked(null), linked("Jobs", { jobs: { deletedAt: 1 } })]) expect(columnsIn(hidden, "customers")).toBe(schemaIn(hidden, "customers").columns);
});

test("a link cell shows two names, the count, and why its database is not there", () => {
  const list = linked("Jobs", { names: { bilal: "" } });
  const main = (row: string, pages = list) => linksIn(pages, "jobs", row).get("cust");
  expect(main("j1")).toEqual({ names: ["chand", "Untitled"], count: 3, problem: null });
  expect(main("j4")).toEqual({ names: [], count: 0, problem: null });
  expect(linksIn(list, "customers", "bilal").get("cust")).toEqual({ names: ["j1", "j2"], count: 2, problem: null });
  expect(main("j1", linked("Jobs", { more: { deletedAt: 1 } }))).toEqual({ names: [], count: 0, problem: "The linked database is in the trash" });
  const unreadable = linked("Jobs", { more: { schema: "{" } });
  expect(main("j1", unreadable)).toEqual({ names: [], count: 0, problem: "The linked database cannot be read" });
  // Nor do the names that are not shown sort the rows, or get found.
  expect(orderIn(unreadable, "jobs", { sort: { column: "cust", desc: true } })).toEqual(["j1", "j2", "j3", "j4"]);
  expect(orderIn(unreadable, "jobs", {}, "asha")).toEqual([]);
  expect(valuesOf(unreadable.find((each) => each.id === "j1")!).cust).toEqual(["chand", "bilal", "asha"]);
  expect(main("j1", list.slice(1))).toEqual({ names: [], count: 0, problem: "The linked database was deleted" });
});

test("link cells are the same when they look the same", () => {
  const at = (more?: Parameters<typeof linked>[1]) => linksIn(linked("Jobs", more), "jobs", "j1");
  expect(sameLinks(at(), at())).toBe(true);
  expect(sameLinks(at(), at({ names: { asha: "third, not drawn" } }))).toBe(true);
  expect(sameLinks(at(), at({ names: { chand: "x" } }))).toBe(false);
  expect(sameLinks(at(), at({ more: { deletedAt: 1 } }))).toBe(false);
  expect(sameLinks(at(), linksIn(linked("Jobs"), "jobs", "j2"))).toBe(false);
  expect(sameLinks(at(), new Map())).toBe(false);
  const without = linked("Jobs").map((each) => (each.id === "chand" ? { ...each, deletedAt: 1 } : each));
  expect(sameLinks(at(), linksIn(without, "jobs", "j1"))).toBe(false);
});

test("rows are sorted by the first linked name from either side, and not by a hidden or gone side", () => {
  const list = linked("Jobs");
  const sort = (desc: boolean) => ({ sort: { column: "cust", desc } });
  expect(orderIn(list, "jobs", sort(false))).toEqual(["j2", "j1", "j3", "j4"]); // No links, or only one to a row that is gone: last both ways.
  expect(orderIn(list, "jobs", sort(true))).toEqual(["j1", "j2", "j3", "j4"]);
  expect(orderIn(linked("Jobs", { names: { j1: "Zed" } }), "customers", sort(true))).toEqual(["asha", "bilal", "chand", "dev"]);
  expect(orderIn(linked("Jobs", { names: { j2: "A" } }).toReversed(), "customers", sort(false))).toEqual(["asha", "bilal", "chand", "dev"]);
  for (const gone of [linked(null), linked("Jobs", { jobs: { deletedAt: 1 } })]) {
    expect(orderIn(gone, "customers", sort(true))).toEqual(["asha", "bilal", "chand", "dev"]);
    expect(columnIn(columnsIn(gone, "customers"), "cust")).toBeNull();
  }
});

test("Search rows finds every linked name, also one the cell does not draw", () => {
  const list = linked("Jobs", { names: { j2: "Paint hall" } });
  expect(orderIn(list, "jobs", {}, "ASHA")).toEqual(["j1"]); // The third of j1.
  expect(orderIn(list, "customers", {}, "paint")).toEqual(["bilal"]);
  expect(orderIn(linked(null, { names: { j2: "Paint hall" } }), "customers", {}, "paint")).toEqual([]);
});
