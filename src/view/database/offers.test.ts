import { expect, test } from "bun:test";
import type { Column, Page } from "../../api.ts";
import { checkOf, fromNames } from "../../formula.ts";
import { schemaOf, writeSchema } from "../../pages.ts";
import { offersOf } from "./offers.ts";

const tab = { filter: {}, sort: null, by: null };
let tick = 0;
const database = (id: string, title: string, columns: Column[], more: Partial<Page> = {}): Page => ({
  id, title, parent: null, position: ++tick, icon: "doc", cover: null, favorite: false, createdAt: tick, updatedAt: tick, deletedAt: null, kind: "page",
  schema: writeSchema({ columns: [{ id: `${id}.name`, name: "Name", type: "title" }, ...columns], tabs: { table: tab, board: tab, calendar: tab } }),
  ...more,
});
const column = (id: string, type: Column["type"], more: Partial<Column> = {}): Column => ({ id, name: id, type, ...(type === "multi" && { choices: [] }), ...more });
const link = (id: string, target: string, back: string | null, name = id) => column(id, "relation", { name, target, back });
const formula = (id: string, stored: string) => column(id, "formula", { formula: stored });

const items = (more: Partial<Page> = {}, ...extra: Column[]) => database("i", "Items", [column("Rate", "number", { format: "rupees" }), column("Tags", "multi"), column("Unit", "text"), ...extra], more);
const customers = database("c", "Customers", [column("City", "text")]);
const jobs = (...extra: Column[]) =>
  database("j", "Jobs", [
    column("Qty", "number"),
    link("item", "i", null, "Item"),
    link("cust", "c", "Jobs", "Customer"),
    formula("Amount", "{item}.{Rate} * {Qty}"),
    formula("State", 'if({Qty} > 1, "a", "b")'),
    formula("Broken", "{State} * 2"),
    ...extra,
  ]);
const linksIn = (pages: readonly Page[], id: string) => Object.fromEntries(offersOf(pages, id).links.map((each) => [each.name, each.texts]));

/** Saves a text as a formula of this database and checks it, as the engine would. */
const problemOf = (pages: readonly Page[], id: string, text: string) => {
  const names = fromNames(pages, id, text);
  if ("error" in names) return names.error;
  const next = pages.map((page) => {
    const schema = page.id === id ? schemaOf(page) : null;
    return !schema || schema === "unreadable" ? page : { ...page, schema: writeSchema({ ...schema, columns: [...schema.columns, formula("new", names.stored)] }) };
  });
  const check = checkOf(next, id, "new");
  return "error" in check ? check.error : null;
};

test("both sides of a link offer single values, sums of numbers and a count, and all of them work", () => {
  const pages = [items(), customers, jobs()];
  expect(linksIn(pages, "j")).toEqual({
    Item: ["[Item].[Name]", "[Item].[Rate]", "[Item].[Unit]", "sum([Item].[Rate])", "count([Item])"],
    Customer: ["[Customer].[Name]", "[Customer].[City]", "count([Customer])"],
  });
  // No Broken, no links, and State only as a single value.
  expect(linksIn(pages, "c")).toEqual({
    Jobs: ["count([Jobs])", "sum([Jobs].[Qty])", "sum([Jobs].[Amount])", "[Jobs].[Name]", "[Jobs].[Qty]", "[Jobs].[Amount]", "[Jobs].[State]"],
  });
  for (const id of ["j", "c"]) for (const { texts } of offersOf(pages, id).links) for (const text of texts) expect([text, problemOf(pages, id, text)]).toEqual([text, null]);
});

test("a hidden other side is not offered, but works when typed", () => {
  const pages = [items(), customers, jobs()];
  expect(linksIn(pages, "i")).toEqual({});
  expect(problemOf(pages, "i", "sum([Jobs].[Qty])")).toBeNull();
});

test("a linked database that is deleted, in the trash or unreadable offers nothing", () => {
  for (const list of [[], [items({ deletedAt: 1 })], [items({ schema: "{" })]]) expect(Object.keys(linksIn([...list, customers, jobs()], "j"))).toEqual(["Customer"]);
  expect(linksIn([items(), customers, { ...jobs(), deletedAt: 1 }], "c")).toEqual({});
});

test("a name with ] is written ]], no name is Untitled, and a name two columns share is not offered", () => {
  const pages = [items({}, column("x", "number", { name: "a]b" }), column("y", "text", { name: "" }), column("z", "text", { name: "Unit" })), customers, jobs(link("odd", "c", null, "Who [x]"))];
  expect(linksIn(pages, "j")).toMatchObject({
    Item: ["[Item].[Name]", "[Item].[Rate]", "[Item].[a]]b]", "[Item].[Untitled]", "sum([Item].[Rate])", "sum([Item].[a]]b])", "count([Item])"],
    "Who [x]": ["[Who [x]]].[Name]", "[Who [x]]].[City]", "count([Who [x]]])"],
  });
  // Customers now has two called Jobs, one of them hidden: neither can be written.
  expect(linksIn(pages, "c")).toEqual({});
  // The same for a link and a plain column, and for two plain ones across a link. The own ones stay: the editor says which to rename.
  const twice = [items(), customers, jobs(column("item2", "text", { name: "Item" }), column("qty2", "number", { name: "Qty" }))];
  expect(Object.keys(linksIn(twice, "j"))).toEqual(["Customer"]);
  expect(offersOf(twice, "j").columns.map((each) => each.name)).toEqual(["Name", "Qty", "Amount", "State", "Broken", "Item", "Qty"]);
  expect(linksIn(twice, "c").Jobs).not.toContain("sum([Jobs].[Qty])");
});
