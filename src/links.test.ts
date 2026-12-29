import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import type { Column, DatabaseSchema, Page } from "./api.ts";
import { checkOf, fromNames, resultOf, toNames } from "./formula.ts";
import { columnOf, columnsOf, linkedRows } from "./links.ts";
import { databaseIn, type Notebook, openNotebook } from "./notebook.ts";
import { readProps, readSchema, rowsOf } from "./pages.ts";

// Jobs, customers and items worked out by hand, through a real notebook. The formulas are typed by name, as in the editor.
const TODAY = "2026-12-23";
const uuid = () => crypto.randomUUID();
const withNotebook = <A>(use: (notes: Notebook, folder: string) => Effect.Effect<A, unknown>) => {
  const folder = mkdtempSync(join(tmpdir(), "daftar-links-"));
  return Effect.runPromise(Effect.scoped(Effect.flatMap(openNotebook(folder), (notes) => use(notes, folder)))).finally(() => rmSync(folder, { recursive: true }));
};
const pageOf = (pages: readonly Page[], id: string) => pages.find((page) => page.id === id)!;
const schemaOf = (pages: readonly Page[], id: string) => readSchema(pageOf(pages, id).schema) as DatabaseSchema;
const propsOf = (pages: readonly Page[], id: string) => readProps(pageOf(pages, id).props);
/** A cell as one value: the amount without its sign for rupees, null when empty, "!…" for an error. */
const cell = (pages: readonly Page[], row: string, column: string) => {
  const result = resultOf(pages, pageOf(pages, row), { id: column }, TODAY);
  switch (result.kind) {
    case "error":
      return `!${result.message}`;
    case "number":
      return Number(result.text.replace(/[₹,]/g, "").replace("−", "-"));
    case "text":
      return result.text;
    default:
      return result.kind === "empty" ? null : result.kind;
  }
};
const cells = (pages: readonly Page[], row: string, columns: readonly string[]) => columns.map((column) => cell(pages, row, column));
const note = (pages: readonly Page[], row: string, column: string) => resultOf(pages, pageOf(pages, row), { id: column }, TODAY).note;
const JOB = ["amount", "gst", "bill", "balance", "status"] as const;
const SUMS = ["total", "gstsum", "owed"] as const;
const same = <A>(times: number, value: A) => Array.from({ length: times }, () => value);
const IN_TRASH = "!Linked row is in the trash";
const DB_IN_TRASH = "!The linked database is in the trash";

/** Adds a formula, typed with names, under a fixed id. */
const say = (notes: Notebook, database: string, id: string, name: string, typed: string) =>
  Effect.gen(function* () {
    const pages = yield* notes.list;
    const formula = fromNames(pages, database, typed);
    if ("error" in formula) throw new Error(`${typed}: ${formula.error}`);
    const schema = schemaOf(pages, database);
    const column: Column = { id, name, type: "formula", formula: formula.stored };
    return yield* notes.setSchema(database, { ...schema, columns: [...schema.columns.filter((each) => each.id !== id), column] });
  });

/**
 * Ravi has j1 (3 × Tea 10.03, all of it paid), j2 (2 × Rice 60) and j3 (Tea, no quantity yet). Asha has j4 (1 × Rice).
 * Amount is rounded and then GST, so j1 is 30.09 + 5.42 = 35.51.
 */
const start = (notes: Notebook) =>
  Effect.gen(function* () {
    const [items, customers, jobs] = [uuid(), uuid(), uuid()];
    for (const [id, title] of [[items, "Items"], [customers, "Customers"], [jobs, "Jobs"]] as const) {
      yield* notes.createDatabase(id, null);
      yield* notes.update(id, { title });
    }
    const pages = yield* notes.list;
    const setUp = (id: string, columns: Column[]) => {
      const { tabs, columns: [name] } = schemaOf(pages, id);
      return notes.setSchema(id, { tabs, columns: [name!, ...columns] });
    };
    yield* setUp(items, [{ id: "rate", name: "Rate", type: "number", format: "rupees" }]);
    yield* setUp(customers, []);
    yield* setUp(jobs, [
      { id: "customer", name: "Customer", type: "relation", target: customers, back: "Jobs" },
      { id: "item", name: "Item", type: "relation", target: items, back: "Jobs" },
      { id: "qty", name: "Qty", type: "number" },
      { id: "paid", name: "Paid", type: "number", format: "rupees" },
    ]);
    yield* say(notes, jobs, "amount", "Amount", "[Qty] * [Item].[Rate]");
    yield* say(notes, jobs, "gst", "GST", "[Amount] * 18%");
    yield* say(notes, jobs, "bill", "Bill", "[Amount] + [GST]");
    yield* say(notes, jobs, "balance", "Balance", "[Bill] - [Paid]");
    yield* say(notes, jobs, "status", "Status", 'if([Balance] = 0, "Paid", "Due")');
    yield* say(notes, customers, "total", "Total", "sum([Jobs].[Amount])");
    yield* say(notes, customers, "gstsum", "GST sum", "sum([Jobs].[GST])");
    yield* say(notes, customers, "count", "Jobs count", "count([Jobs])");
    yield* say(notes, customers, "owed", "Owed", "sum([Jobs].[Balance])");
    const add = (parent: string, title: string, values: Record<string, number>, links: Record<string, string> = {}) =>
      Effect.gen(function* () {
        const id = uuid();
        yield* notes.create(id, parent);
        yield* notes.update(id, { title });
        for (const [column, value] of Object.entries(values)) yield* notes.setCell(id, column, value);
        for (const [column, other] of Object.entries(links)) yield* notes.setLink(id, column, other, true);
        return id;
      });
    for (const id of [items, customers, jobs]) {
      const [first] = rowsOf(pages, id); // The row every new database starts with.
      yield* notes.trash(first!.id);
      yield* notes.remove(first!.id);
    }
    const tea = yield* add(items, "Tea", { rate: 10.03 });
    const rice = yield* add(items, "Rice", { rate: 60 });
    const ravi = yield* add(customers, "Ravi", {});
    const asha = yield* add(customers, "Asha", {});
    const j1 = yield* add(jobs, "J1", { qty: 3, paid: 35.51 }, { customer: ravi, item: tea });
    const j2 = yield* add(jobs, "J2", { qty: 2 }, { customer: ravi, item: rice });
    const j3 = yield* add(jobs, "J3", {}, { customer: ravi, item: tea });
    const j4 = yield* add(jobs, "J4", { qty: 1 }, { customer: asha, item: rice });
    const drop = (from: DatabaseSchema, id: string) => ({ ...from, columns: from.columns.filter((column) => column.id !== id) });
    return { pages: yield* notes.list, items, customers, jobs, tea, rice, ravi, asha, j1, j2, j3, j4, add, drop };
  });
type Start = Effect.Success<ReturnType<typeof start>>;

/** Every result of the start data, as worked out by hand. */
const unchanged = (pages: readonly Page[], { ravi, asha, j1, j2, j3, j4 }: Start) => {
  expect(cells(pages, j1, JOB)).toEqual([30.09, 5.42, 35.51, 0, "Paid"]);
  expect(cells(pages, j2, JOB)).toEqual([120, 21.6, 141.6, 141.6, "Due"]);
  expect(cells(pages, j3, JOB)).toEqual(same(5, null)); // Blank, not "Paid".
  expect(cells(pages, j4, JOB)).toEqual([60, 10.8, 70.8, 70.8, "Due"]);
  expect(cells(pages, ravi, [...SUMS, "count"])).toEqual([150.09, 27.02, 141.6, 3]);
  expect(cells(pages, asha, [...SUMS, "count"])).toEqual([60, 10.8, 70.8, 1]);
  expect(SUMS.map((column) => note(pages, ravi, column))).toEqual(same(3, "1 of 3 linked rows is empty"));
  expect(SUMS.map((column) => note(pages, asha, column))).toEqual(same(3, null));
  expect([note(pages, ravi, "count"), note(pages, asha, "count")]).toEqual([null, null]);
};
/** One notebook with the start data, for one test. */
const shop = (use: (notes: Notebook, made: Start, folder: string) => Effect.Effect<unknown, unknown>) => () =>
  withNotebook((notes, folder) => Effect.flatMap(start(notes), (made) => use(notes, made, folder)));

// ── Money ────────────────────────────────────────────────────────────────────
test("four jobs and two customers, to the paisa; a new rate or quantity reaches the totals", shop((notes, made) =>
  Effect.gen(function* () {
    const { tea, ravi, j1, j2 } = made;
    unchanged(made.pages, made);
    let pages = yield* notes.setCell(tea, "rate", 11);
    expect(cells(pages, j1, JOB)).toEqual([33, 5.94, 38.94, 3.43, "Due"]);
    expect(cells(pages, ravi, ["total", "owed"])).toEqual([153, 145.03]);
    expect(cells(pages, j2, JOB)).toEqual([120, 21.6, 141.6, 141.6, "Due"]);
    unchanged(yield* notes.setCell(tea, "rate", 10.03), made);

    pages = yield* notes.setCell(j1, "qty", 4);
    expect(cells(pages, j1, JOB)).toEqual([40.12, 7.22, 47.34, 11.83, "Due"]);
    expect(cell(pages, ravi, "total")).toBe(160.12);
    unchanged(yield* notes.setCell(j1, "qty", 3), made);
  }),
));

test("ten jobs of ₹10.03: GST per job adds up to 18.10, on the total it is 18.05", shop((notes, { customers, jobs, tea, add }) =>
  Effect.gen(function* () {
    yield* say(notes, customers, "ontotal", "GST on total", "[Total] * 18%");
    const meena = yield* add(customers, "Meena", {});
    for (let i = 0; i < 10; i++) yield* add(jobs, `T${i}`, { qty: 1 }, { customer: meena, item: tea });
    expect(cells(yield* notes.list, meena, ["total", "gstsum", "ontotal", "count"])).toEqual([100.3, 18.1, 18.05, 10]);
  }),
));

test("a second item on a job is an error all the way up, and taking it away heals it", shop((notes, made) =>
  Effect.gen(function* () {
    const { rice, ravi, asha, j1 } = made;
    const pages = yield* notes.setLink(j1, "item", rice, true);
    const two = "!2 linked rows, use sum";
    expect(cells(pages, j1, JOB)).toEqual(same(5, two));
    expect(cells(pages, ravi, [...SUMS, "count"])).toEqual([two, two, two, 3]);
    expect(cell(pages, asha, "total")).toBe(60);
    unchanged(yield* notes.setLink(j1, "item", rice, false), made);
  }),
));

test("no jobs is 0 without a mark, only an empty job is 0 with one", shop((notes, { customers, ravi, asha, j3, add }) =>
  Effect.gen(function* () {
    yield* say(notes, customers, "average", "Average", "[Total] / [Jobs count]");
    const zoya = yield* add(customers, "Zoya", {});
    let pages = yield* notes.list;
    expect(cells(pages, zoya, [...SUMS, "count", "average"])).toEqual([0, 0, 0, 0, "!Divided by zero"]);
    expect(note(pages, zoya, "total")).toBeNull();
    yield* notes.setLink(j3, "customer", ravi, false);
    pages = yield* notes.setLink(j3, "customer", zoya, true);
    expect([cell(pages, zoya, "total"), note(pages, zoya, "total")]).toEqual([0, "1 of 1 linked rows is empty"]);
    expect([note(pages, ravi, "total"), note(pages, asha, "total")]).toEqual([null, null]);
  }),
));

test("the mark counts a job once, and travels back to a job that pulls the total", shop((notes, { customers, jobs, ravi, j2, j4 }) =>
  Effect.gen(function* () {
    yield* say(notes, customers, "both", "Both", "[Total] + [GST sum]");
    const pages = yield* say(notes, jobs, "ctotal", "Customer total", "[Customer].[Total]");
    expect([cell(pages, ravi, "both"), note(pages, ravi, "both")]).toEqual([177.11, "1 of 3 linked rows is empty"]);
    expect([cell(pages, j2, "ctotal"), note(pages, j2, "ctotal")]).toEqual([150.09, "1 of 3 linked rows is empty"]);
    expect([cell(pages, j4, "ctotal"), note(pages, j4, "ctotal")]).toEqual([60, null]);
  }),
));

test("an amount above 10,00,000 crore is Too large there and in the total", shop((notes, { ravi, asha, j1 }) =>
  Effect.gen(function* () {
    const pages = yield* notes.setCell(j1, "qty", 1e13);
    expect(cells(pages, j1, JOB)).toEqual(same(5, "!Too large"));
    expect(cells(pages, ravi, [...SUMS, "count"])).toEqual([...same(3, "!Too large"), 3]);
    expect(cell(pages, asha, "total")).toBe(60);
  }),
));

test("two link columns to one database: each total uses its own", shop((notes, { customers, jobs, ravi, asha, j1 }) =>
  Effect.gen(function* () {
    const schema = schemaOf(yield* notes.list, jobs);
    yield* notes.setSchema(jobs, { ...schema, columns: [...schema.columns, { id: "ship", name: "Ship to", type: "relation", target: customers, back: "Shipped" }] });
    yield* say(notes, customers, "shipped", "Shipped total", "sum([Shipped].[Amount])");
    const pages = yield* notes.setLink(j1, "ship", asha, true);
    expect([cells(pages, ravi, ["total", "shipped"]), cells(pages, asha, ["total", "shipped"])]).toEqual([[150.09, 0], [60, 30.09]]);
    expect([note(pages, ravi, "shipped"), note(pages, asha, "shipped")]).toEqual([null, null]);
  }),
));

test("a total that comes back to itself across a link says so in both databases, and heals", shop((notes, made) =>
  Effect.gen(function* () {
    const { jobs, customers, ravi, asha, j1, j4 } = made;
    const pages = yield* say(notes, jobs, "amount", "Amount", "[Customer].[Total]");
    for (const [row, column] of [[j1, "amount"], [j4, "amount"], [ravi, "total"], [asha, "total"]] as const) expect(cell(pages, row, column)).toMatch(/^!(Amount and Total|Total and Amount) use each other$/);
    expect(cell(pages, ravi, "count")).toBe(3);
    expect("error" in checkOf(pages, customers, "total")).toBe(true);
    unchanged(yield* say(notes, jobs, "amount", "Amount", "[Qty] * [Item].[Rate]"), made);
  }),
));

test("a job of two customers counts in full for both", shop((notes, { ravi, asha, j2 }) =>
  Effect.gen(function* () {
    const pages = yield* notes.setLink(j2, "customer", asha, true);
    expect([cell(pages, ravi, "total"), cell(pages, asha, "total")]).toEqual([150.09, 180]);
  }),
));

// ── Both sides ───────────────────────────────────────────────────────────────
test("one change to a link is one id in one row, seen from both sides", shop((notes, made) =>
  Effect.gen(function* () {
    const { customers, ravi, asha, j1, j2, j3, j4 } = made;
    const jobsOf = (pages: readonly Page[], row: string) => linkedRows(pages, pageOf(pages, row), columnOf(pages, customers, "customer")!).alive.map((page) => page.id);
    let pages = yield* notes.setLink(j4, "customer", ravi, true);
    expect(propsOf(pages, j4).customer).toEqual([asha, ravi]);
    expect(propsOf(pages, ravi)).toEqual({});
    expect([jobsOf(pages, ravi), jobsOf(pages, asha)]).toEqual([[j1, j2, j3, j4], [j4]]);
    expect(cell(pages, ravi, "total")).toBe(210.09);
    pages = yield* notes.setLink(j4, "customer", ravi, false);
    expect(propsOf(pages, j4).customer).toEqual([asha]);
    expect(jobsOf(pages, ravi)).toEqual([j1, j2, j3]);
    unchanged(pages, made);

    // Quick changes of one link, and of one row from both sides, each a call of its own.
    for (const on of [true, false, true]) pages = yield* notes.setLink(j4, "customer", ravi, on);
    expect(propsOf(pages, j4).customer).toEqual([asha, ravi]);
    // The one in the middle fails: the others are kept.
    yield* notes.trash(j3);
    yield* notes.trash(j1);
    yield* notes.setLink(j2, "customer", asha, true);
    yield* Effect.flip(notes.setLink(j1, "customer", asha, true));
    pages = yield* notes.setLink(j4, "customer", ravi, false);
    expect([propsOf(pages, j2).customer, propsOf(pages, j1).customer, propsOf(pages, j4).customer]).toEqual([[ravi, asha], [ravi], [asha]]);
  }),
));

test("a row cannot link to itself, and a refused link writes nothing", shop((notes, { j1 }) =>
  Effect.gen(function* () {
    const before = JSON.stringify(yield* notes.list);
    expect((yield* Effect.flip(notes.setLink(j1, "customer", j1, true))).message).toContain("not in the database that Customer links to");
    expect(JSON.stringify(yield* notes.list)).toBe(before);
  }),
));

test("the other side hidden, shown and renamed: links and totals stay, the formula follows the name", shop((notes, made) =>
  Effect.gen(function* () {
    const { customers, jobs } = made;
    const schema = schemaOf(made.pages, jobs);
    const back = (name: string | null) => notes.setSchema(jobs, { ...schema, columns: schema.columns.map((column) => (column.id === "customer" ? { ...column, back: name } : column)) });
    const total = (pages: readonly Page[]) => toNames(pages, customers, schemaOf(pages, customers).columns.find((column) => column.id === "total")!.formula!);
    let pages = yield* back(null);
    expect(columnOf(pages, customers, "customer")).toMatchObject({ hidden: true });
    unchanged(pages, made);
    expect(fromNames(pages, customers, "sum([Jobs].[Amount])")).toEqual({ stored: "sum({customer}.{amount})" }); // Hidden, it still works when typed.
    pages = yield* back("Orders");
    expect(columnOf(pages, customers, "customer")).toMatchObject({ hidden: false, name: "Orders" });
    expect(total(pages)).toBe("sum([Orders].[Amount])");
    unchanged(pages, made);
    pages = yield* back("Jobs");
    expect([total(pages), pageOf(pages, customers).schema === pageOf(made.pages, customers).schema]).toEqual(["sum([Jobs].[Amount])", true]);
  }),
));

test("links that cannot be seen stay in place while others come and go", shop((notes, { items, rice, tea, j1, add }) =>
  Effect.gen(function* () {
    const [gone, hidden] = [yield* add(items, "Gone", {}), yield* add(items, "Hidden", {})];
    yield* notes.setLink(j1, "item", gone, true);
    yield* notes.setLink(j1, "item", hidden, true);
    yield* notes.trash(gone);
    yield* notes.remove(gone);
    yield* notes.trash(hidden);
    expect(propsOf(yield* notes.setLink(j1, "item", rice, true), j1).item).toEqual([tea, gone, hidden, rice]);
    expect(propsOf(yield* notes.setLink(j1, "item", tea, false), j1).item).toEqual([gone, hidden, rice]);
  }),
));

// ── Undo ─────────────────────────────────────────────────────────────────────
test("Undo of a deleted link column brings back both sides, also a link to a row in the trash", shop((notes, made) =>
  Effect.gen(function* () {
    const { customers, jobs, ravi, asha, j1, j4, drop } = made;
    const schema = schemaOf(made.pages, jobs);
    yield* notes.setLink(j4, "customer", ravi, true);
    yield* notes.trash(ravi);
    let pages = yield* notes.setSchema(jobs, drop(schema, "customer"));
    expect([columnOf(pages, jobs, "customer"), columnOf(pages, customers, "customer")]).toEqual([undefined, undefined]);
    expect(cells(pages, asha, [...SUMS, "count"])).toEqual(same(4, "!A column was deleted"));
    yield* notes.setSchema(jobs, schema);
    pages = yield* notes.restore(ravi);
    expect([propsOf(pages, j4).customer, propsOf(pages, j1).customer]).toEqual([[asha, ravi], [ravi]]);
    unchanged(yield* notes.setLink(j4, "customer", ravi, false), made);
  }),
));

test("Undo of a deleted Rate heals every formula that came to it; the count never needed it", shop((notes, made) =>
  Effect.gen(function* () {
    const { items, ravi, asha, j1, j3, j4, drop } = made;
    const schema = schemaOf(made.pages, items);
    const pages = yield* notes.setSchema(items, drop(schema, "rate"));
    for (const job of [j1, j3, j4]) expect(cells(pages, job, JOB)).toEqual(same(5, "!A column was deleted"));
    expect([cells(pages, ravi, [...SUMS, "count"]), cell(pages, asha, "count")]).toEqual([[...same(3, "!A column was deleted"), 3], 1]);
    unchanged(yield* notes.setSchema(items, schema), made);
  }),
));

test("a link column back by Undo after its database was deleted forever says so, and can be deleted again", shop((notes, { customers, jobs, j1, ravi, drop }) =>
  Effect.gen(function* () {
    yield* say(notes, jobs, "ctotal", "Customer total", "[Customer].[Total]");
    const schema = schemaOf(yield* notes.list, jobs);
    yield* notes.setSchema(jobs, drop(schema, "customer"));
    yield* notes.trash(customers);
    yield* notes.remove(customers);
    let pages = yield* notes.setSchema(jobs, schema);
    expect([cell(pages, j1, "ctotal"), propsOf(pages, j1).customer]).toEqual(["!The linked database was deleted", [ravi]]);
    pages = yield* notes.setSchema(jobs, drop(schema, "customer"));
    expect(columnsOf(pages, jobs).some((column) => column.id === "customer")).toBe(false);

  }),
));

test("putting a quantity back leaves a link made in the meantime", shop((notes, { ravi, asha, j4 }) =>
  Effect.gen(function* () {
    yield* notes.setCell(j4, "qty", 5);
    yield* notes.setLink(j4, "customer", ravi, true);
    expect(propsOf(yield* notes.setCell(j4, "qty", 1), j4)).toMatchObject({ qty: 1, customer: [asha, ravi] });
  }),
));

// ── Trash, restore, deleted forever ──────────────────────────────────────────
test("an item in the trash is an error in its jobs and their customer, also for a job without a quantity", shop((notes, made) =>
  Effect.gen(function* () {
    const { tea, ravi, asha, j1, j2, j3, j4 } = made;
    let pages = yield* notes.trash(tea);
    for (const job of [j1, j3]) expect(cells(pages, job, JOB)).toEqual(same(5, IN_TRASH));
    expect([cell(pages, j2, "amount"), cell(pages, j4, "amount")]).toEqual([120, 60]);
    expect([cells(pages, ravi, [...SUMS, "count"]), cell(pages, asha, "total")]).toEqual([[...same(3, IN_TRASH), 3], 60]);
    unchanged(yield* notes.restore(tea), made);

    // Unlinked while it is in the trash: a surprise link does not come back with it.
    yield* notes.trash(tea);
    pages = yield* notes.setLink(j1, "item", tea, false);
    expect([cell(pages, j1, "amount"), cell(pages, ravi, "total")]).toEqual([null, IN_TRASH]); // j3 still has it.
    pages = yield* notes.restore(tea);
    expect([Object.hasOwn(propsOf(pages, j1), "item"), cell(pages, ravi, "total"), note(pages, ravi, "total")]).toEqual([false, 120, "2 of 3 linked rows are empty"]);
  }),
));

test("a job in the trash drops out of the totals; restored beside a trashed item it is an error", shop((notes, made) =>
  Effect.gen(function* () {
    const { tea, ravi, j1, j3 } = made;
    let pages = yield* notes.trash(j1);
    expect([cells(pages, ravi, [...SUMS, "count"]), note(pages, ravi, "total")]).toEqual([[120, 21.6, 141.6, 2], "1 of 2 linked rows is empty"]);
    unchanged(yield* notes.restore(j1), made);

    yield* notes.trash(j3); // Or it would be the error.
    yield* notes.trash(j1);
    pages = yield* notes.trash(tea);
    expect(cell(pages, ravi, "total")).toBe(120);
    pages = yield* notes.restore(j1);
    expect([cell(pages, j1, "amount"), cell(pages, ravi, "total")]).toEqual([IN_TRASH, IN_TRASH]);
  }),
));

test("an item deleted forever: empty, not 0 and not an error; its id stays and does not count as a second item", shop((notes, { tea, rice, ravi, j1, jobs }) =>
  Effect.gen(function* () {
    yield* say(notes, jobs, "rates", "Rates", "sum([Item].[Rate])");
    yield* say(notes, jobs, "items", "How many", "count([Item])");
    yield* notes.trash(tea);
    let pages = yield* notes.remove(tea);
    expect(cells(pages, j1, JOB)).toEqual([null, null, null, -35.51, "Due"]); // Only Paid is left: an empty bill counts as 0 beside it.
    expect([cell(pages, ravi, "total"), note(pages, ravi, "total")]).toEqual([120, "2 of 3 linked rows are empty"]);
    pages = yield* notes.setLink(j1, "item", rice, true);
    expect([propsOf(pages, j1).item, cell(pages, j1, "amount")]).toEqual([[tea, rice], 180]);
    // The id is no linked row, so it is not counted as an empty one either.
    expect([...cells(pages, j1, ["rates", "items"]), note(pages, j1, "rates")]).toEqual([60, 1, null]);
  }),
));

test("count leaves out an item in the trash, where the sum is an error", shop((notes, { tea, rice, j1, jobs }) =>
  Effect.gen(function* () {
    yield* say(notes, jobs, "rates", "Rates", "sum([Item].[Rate])");
    yield* say(notes, jobs, "items", "How many", "count([Item])");
    yield* notes.setLink(j1, "item", rice, true);
    expect(cells(yield* notes.trash(tea), j1, ["rates", "items"])).toEqual([IN_TRASH, 1]);
  }),
));

test("a whole database in the trash: every formula over it says so, never 0; restore heals", shop((notes, made) =>
  Effect.gen(function* () {
    const { items, customers, jobs, ravi, asha, j1, j3, j4 } = made;
    let pages = yield* notes.trash(items);
    for (const job of [j1, j3, j4]) expect(cells(pages, job, JOB)).toEqual(same(5, DB_IN_TRASH));
    expect([cells(pages, ravi, [...SUMS, "count"]), cells(pages, asha, [...SUMS, "count"])]).toEqual([[...same(3, DB_IN_TRASH), 3], [...same(3, DB_IN_TRASH), 1]]);
    expect(linkedRows(pages, pageOf(pages, j1), columnOf(pages, jobs, "item")!)).toEqual({ alive: [], trashed: [] });
    unchanged(yield* notes.restore(items), made);
    pages = yield* notes.trash(jobs);
    expect(columnOf(pages, customers, "customer")).toBeUndefined();
    expect(cells(pages, ravi, [...SUMS, "count"])).toEqual(same(4, DB_IN_TRASH));
    unchanged(yield* notes.restore(jobs), made);
  }),
));

test("an item that an older app moved out of its database is a page, and its links are ignored", shop((notes, { tea, ravi, j1 }, folder) =>
  Effect.gen(function* () {
    const db = new Database(databaseIn(folder));
    db.run("UPDATE page SET parent = NULL WHERE id = ?", [tea]);
    db.close();
    const pages = yield* notes.list;
    expect(yield* notes.open(tea)).toContain("doc");
    expect([pageOf(pages, tea).parent, propsOf(pages, j1).item, cell(pages, j1, "amount")]).toEqual([null, [tea], null]);
    expect([cell(pages, ravi, "total"), note(pages, ravi, "total")]).toEqual([120, "2 of 3 linked rows are empty"]);
  }),
));

test("Items deleted forever: an error in every formula over it, the other values untouched, the column can go", shop((notes, { pages: before, items, jobs, ravi, j1, j2, j4, drop }) =>
  Effect.gen(function* () {
    yield* notes.trash(items);
    let pages = yield* notes.remove(items);
    for (const job of [j1, j2, j4]) expect([cells(pages, job, JOB), propsOf(pages, job)]).toEqual([same(5, "!The linked database was deleted"), propsOf(before, job)]);
    expect(cells(pages, ravi, [...SUMS, "count"])).toEqual([...same(3, "!The linked database was deleted"), 3]);
    pages = yield* notes.setSchema(jobs, drop(schemaOf(pages, jobs), "item"));
    expect(cell(pages, j1, "amount")).toBe("!A column was deleted");
  }),
));

test("a customer in the trash is an error in each job that pulls the total", shop((notes, { jobs, ravi, j1, j2, j3, j4 }) =>
  Effect.gen(function* () {
    yield* say(notes, jobs, "ctotal", "Customer total", "[Customer].[Total]");
    const pages = yield* notes.trash(ravi);
    expect([j1, j2, j3, j4].map((job) => cell(pages, job, "ctotal"))).toEqual([IN_TRASH, IN_TRASH, IN_TRASH, 60]);
  }),
));

// ── What is in the file ──────────────────────────────────────────────────────
test("the file holds links once, on the main side, and never a result", shop((notes, { jobs, customers, ravi, j1, j2 }, folder) =>
  Effect.gen(function* () {
    const read = () => {
      const db = new Database(databaseIn(folder), { readonly: true });
      const rows = db.query<{ id: string; parent: string; props: string | null; schema: string | null; text: string }, []>("SELECT id, parent, props, schema, text FROM page ORDER BY id").all();
      const version = db.query<{ user_version: number }, []>("PRAGMA user_version").get()!.user_version;
      db.close();
      return { rows, version };
    };
    const { rows, version } = read();
    expect(version).toBe(4);
    for (const row of rows.filter((each) => each.parent === jobs)) expect(Object.keys(JSON.parse(row.props!).values).every((id) => ["customer", "item", "qty", "paid"].includes(id))).toBe(true);
    for (const row of rows.filter((each) => each.parent === customers)) expect(JSON.parse(row.props!)).toEqual({ v: 1, values: {} });
    for (const row of rows) expect([row.props, row.text].join("\n")).not.toMatch(/30\.09|150\.09|"Paid"|Due|₹|\b120\b/);

    // One more link column and one link: only that schema and that row differ.
    const schema = schemaOf(yield* notes.list, jobs);
    yield* notes.setSchema(jobs, { ...schema, columns: [...schema.columns, { id: "ship", name: "Ship to", type: "relation", target: customers, back: "Shipped" }] });
    yield* notes.setLink(j2, "ship", ravi, true);
    const after = read();
    expect(after.version).toBe(4);
    expect(after.rows.filter((row, i) => JSON.stringify(row) !== JSON.stringify(rows[i])).map((row) => row.id).sort()).toEqual([jobs, j2].sort());
    expect([JSON.parse(after.rows.find((row) => row.id === jobs)!.schema!).v, after.rows.find((row) => row.id === j1)!.props]).toEqual([1, rows.find((row) => row.id === j1)!.props]);
  }),
));
