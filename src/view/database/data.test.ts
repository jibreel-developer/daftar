import { expect, test } from "bun:test";
import type { Column, DatabaseSchema, Page, Tab } from "../../api.ts";
import { writeProps, writeSchema } from "../../pages.ts";
import { filtersOf, resultOf, sameResults, shownRows } from "./data.ts";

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
  id, title: id, parent: null, position: 0, icon: "doc", cover: null, favorite: false, createdAt: 0, updatedAt: 0, deletedAt: null, ...more,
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
