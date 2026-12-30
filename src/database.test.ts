import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import type { Column, DatabaseSchema, Page } from "./api.ts";
import { resultOf, toNames } from "./formula.ts";
import { columnOf, columnsOf, linkedRows } from "./links.ts";
import { databaseIn, type Notebook, openNotebook } from "./notebook.ts";
import { addChoices, childrenOf, convert, fits, insideOf, isAlive, readProps, readSchema, rowsOf, writeProps, writeSchema } from "./pages.ts";
import { EMPTY_DOC, propsText } from "./text.ts";

const withNotebook = <A>(use: (notes: Notebook, folder: string) => Effect.Effect<A, unknown>) => {
  const folder = mkdtempSync(join(tmpdir(), "daftar-db-"));
  return Effect.runPromise(Effect.scoped(Effect.flatMap(openNotebook(folder), (notes) => use(notes, folder)))).finally(() =>
    rmSync(folder, { recursive: true }),
  );
};
const schemaOf = (pages: readonly Page[], id: string) => readSchema(pages.find((page) => page.id === id)!.schema) as DatabaseSchema;
const propsOf = (pages: readonly Page[], id: string) => readProps(pages.find((page) => page.id === id)!.props);
const hits = (notes: Notebook, query: string) => Effect.map(notes.search(query), (found) => found.map((hit) => hit.id));
const DB = crypto.randomUUID();

test("a new database has Name, Status and Date and one row, and rows stay out of the page tree", () =>
  withNotebook((notes) =>
    Effect.gen(function* () {
      const top = (yield* notes.list)[0]!.id;
      let pages = yield* notes.createDatabase(DB, top);
      const schema = schemaOf(pages, DB);
      expect(schema.columns.map((column) => [column.name, column.type])).toEqual([["Name", "title"], ["Status", "select"], ["Date", "date"]]);
      expect(schema.columns[1]!.choices!.map((choice) => choice.label)).toEqual(["To do", "Doing", "Done"]);
      expect(rowsOf(pages, DB).length).toBe(1);
      expect(childrenOf(pages, DB)).toEqual([]);
      expect(childrenOf(pages, top).map((page) => page.id)).toEqual([DB]);

      const row = crypto.randomUUID();
      pages = yield* notes.create(row, DB);
      expect(rowsOf(pages, DB).at(-1)!.id).toBe(row); // New rows go last.
      expect(propsOf(pages, row)).toEqual({});
      expect(insideOf(pages, top).length).toBe(3);

      const error = (work: Effect.Effect<unknown, { message: string }>) => Effect.map(Effect.flip(work), (failed) => failed.message);
      expect(yield* error(notes.move(row, null, null))).toContain("stays in its database");
      expect(yield* error(notes.move(top, DB, null))).toContain("only rows");
      expect(yield* error(notes.createDatabase(crypto.randomUUID(), DB))).toContain("inside a database");
      expect(yield* error(notes.createDatabase(crypto.randomUUID(), row))).toContain("inside a row");
      expect(yield* error(notes.setCell(row, schema.columns[2]!.id, "2026-02-30"))).toContain("does not fit");
      expect(yield* error(notes.setCell(row, schema.columns[0]!.id, "x"))).toContain("no longer exists");
      expect(yield* error(notes.setSchema(DB, { ...schema, columns: schema.columns.slice(1) }))).toContain("one Name column");
      expect((yield* notes.list).length).toBe(4); // The refused database left nothing behind.
    }),
  ));

const column = (type: Column["type"], choices?: string[]): Column => ({
  id: "c",
  name: "C",
  type,
  ...(choices && { choices: choices.map((label, i) => ({ id: `id${i}`, label, colour: "grey" as const })) }),
});

test("a change of type keeps only the values that fit", () => {
  const text = column("text");
  expect(convert(" 1,16,000 ", text, column("number"))).toBe(116000);
  expect(convert("twelve", text, column("number"))).toBeUndefined();
  expect(convert(12.5, column("number"), text)).toBe("12.5");
  expect(convert("2026-12-20", text, column("date"))).toBe("2026-12-20");
  expect(convert("2026-02-30", text, column("date"))).toBeUndefined();
  expect(convert("doing", text, column("select", ["Doing"]))).toBe("id0");
  expect(convert("id1", column("select", ["a", "b"]), column("multi", ["a", "b"]))).toEqual(["id1"]);
  expect(convert(["id1", "id0"], column("multi", ["a", "b"]), column("select", ["a", "b"]))).toBe("id1");
  expect(convert(["id1", "id0"], column("multi", ["a", "b"]), text)).toBe("b, a");
  expect(convert(true, column("checkbox"), text)).toBeUndefined();
  expect(convert("x", text, column("checkbox"))).toBeUndefined();
  expect(convert(5, text, column("number"))).toBeUndefined(); // Did not fit its own column either.
  expect(fits("gone", column("select", ["a"]))).toBe(false);
  expect(addChoices(column("select", ["Doing"]), ["doing", "New", " New "]).choices!.map((choice) => choice.label)).toEqual(["Doing", "New"]);
});

test("changing a column's type converts every row, and search follows the labels", () =>
  withNotebook((notes) =>
    Effect.gen(function* () {
      let pages = yield* notes.createDatabase(DB, null);
      const schema = schemaOf(pages, DB);
      const [, status, date] = schema.columns;
      const [one, two] = [rowsOf(pages, DB)[0]!.id, crypto.randomUUID()];
      yield* notes.create(two, DB);
      yield* notes.setCell(one, status!.id, status!.choices![1]!.id);
      yield* notes.setCell(one, date!.id, "2026-12-20");
      yield* notes.setCell(two, date!.id, "2026-01-02");
      expect(yield* hits(notes, "doing")).toEqual([one]);

      // A choice renamed: search finds the new label, never the id.
      const renamed = { ...status!, choices: status!.choices!.map((choice, i) => (i === 1 ? { ...choice, label: "Busy" } : choice)) };
      yield* notes.setSchema(DB, { ...schema, columns: [schema.columns[0]!, renamed, date!] });
      expect(yield* hits(notes, "doing")).toEqual([]);
      expect(yield* hits(notes, "busy")).toEqual([one]);
      expect(yield* hits(notes, status!.choices![1]!.id)).toEqual([]);

      // Date to Select makes a choice per date; Select to Number keeps nothing.
      pages = yield* notes.setSchema(DB, { ...schema, columns: [schema.columns[0]!, { ...renamed, type: "number" }, { ...date!, type: "select" }] });
      const next = schemaOf(pages, DB);
      expect(next.columns[2]!.choices!.map((choice) => choice.label)).toEqual(["2026-12-20", "2026-01-02"]);
      expect(propsOf(pages, one)).toEqual({ [date!.id]: next.columns[2]!.choices![0]!.id });
      expect(propsOf(pages, two)).toEqual({ [date!.id]: next.columns[2]!.choices![1]!.id });
      expect(yield* hits(notes, "2026-01")).toEqual([two]);
    }),
  ));

test("a deleted column keeps its values, so putting it back brings them back", () =>
  withNotebook((notes) =>
    Effect.gen(function* () {
      let pages = yield* notes.createDatabase(DB, null);
      const schema = schemaOf(pages, DB);
      const row = rowsOf(pages, DB)[0]!.id;
      const status = schema.columns[1]!;
      yield* notes.setCell(row, status.id, status.choices![2]!.id);
      yield* notes.setSchema(DB, { ...schema, columns: schema.columns.filter((each) => each !== status) });
      expect(yield* hits(notes, "done")).toEqual([]);
      pages = yield* notes.setSchema(DB, schema);
      expect(propsOf(pages, row)).toEqual({ [status.id]: status.choices![2]!.id });
      expect(yield* hits(notes, "done")).toEqual([row]);
      // Undo of a row's delete is a restore, which keeps its values.
      yield* notes.trash(row);
      pages = yield* notes.restore(row);
      expect(rowsOf(pages, DB).map((each) => each.id)).toEqual([row]);
      expect(yield* hits(notes, "done")).toEqual([row]);
      expect(schemaOf(yield* notes.setSchema(DB, { ...schema, widths: { [status.id]: 240 } }), DB).widths).toEqual({ [status.id]: 240 });
    }),
  ));

test("a database goes to the trash with its rows; rows deleted before stay deleted", () =>
  withNotebook((notes) =>
    Effect.gen(function* () {
      let pages = yield* notes.createDatabase(DB, null);
      const [kept, gone] = [rowsOf(pages, DB)[0]!.id, crypto.randomUUID()];
      yield* notes.create(gone, DB);
      yield* notes.update(kept, { title: "kept row" });
      yield* notes.update(gone, { title: "gone row" });
      yield* notes.trash(gone);
      pages = yield* notes.trash(DB);
      expect(pages.filter((page) => isAlive(pages, page)).length).toBe(1);
      expect(yield* hits(notes, "row")).toEqual([]);
      pages = yield* notes.restore(DB);
      expect(rowsOf(pages, DB).map((each) => each.id)).toEqual([kept]);
      expect(yield* hits(notes, "row")).toEqual([kept]);
      // Deleting the database forever takes every row with it, also the one deleted on its own.
      yield* notes.trash(DB);
      pages = yield* notes.remove(DB);
      expect(pages.some((page) => page.id === kept)).toBe(false);
      expect(pages.find((page) => page.id === gone)).toMatchObject({ parent: null });
    }),
  ));

test("2,000 rows are listed fast", async () => {
  const folder = mkdtempSync(join(tmpdir(), "daftar-db-"));
  await Effect.runPromise(Effect.scoped(Effect.flatMap(openNotebook(folder), (notes) => notes.createDatabase(DB, null))));
  const db = new Database(join(folder, "notes.db"));
  const choices = readSchema(db.query<{ schema: string }, [string]>("SELECT schema FROM page WHERE id = ?").get(DB)!.schema) as DatabaseSchema;
  const choice = choices.columns[1]!.choices![0]!.id;
  const insert = db.query("INSERT INTO page (id, parent, position, title, icon, doc, text, created_at, updated_at, props) VALUES (?, ?, ?, ?, 'doc', ?, '', 1, 1, ?)");
  db.transaction(() => {
    for (let i = 0; i < 2000; i++) insert.run(crypto.randomUUID(), DB, i + 1, `Row ${i}`, EMPTY_DOC, writeProps({ [choices.columns[1]!.id]: choice }));
  })();
  db.close();
  try {
    await Effect.runPromise(
      Effect.scoped(
        Effect.flatMap(openNotebook(folder), (notes) =>
          Effect.gen(function* () {
            const start = performance.now();
            const pages = yield* notes.list;
            const rows = rowsOf(pages, DB);
            const words = rows.map((row) => propsText(readProps(row.props), choices.columns));
            const took = performance.now() - start;
            expect(rows.length).toBe(2001);
            expect(words[1]).toBe("To do");
            expect(took).toBeLessThan(200);
          }),
        ),
      ),
    );
  } finally {
    rmSync(folder, { recursive: true });
  }
});

// ── Stage 3: links and formulas ──────────────────────────────────────────────
const TODAY = "2026-12-23";
const uuid = () => crypto.randomUUID();
/** The message of a refused change, after checking that it left every page exactly as it was. */
const refusal = (notes: Notebook, work: Effect.Effect<unknown, { message: string }>) =>
  Effect.gen(function* () {
    const before = JSON.stringify(yield* notes.list);
    const message = yield* Effect.map(Effect.flip(work), (failed) => failed.message);
    expect(JSON.stringify(yield* notes.list)).toBe(before);
    return message;
  });
/** A formula cell as one value: its text, null when empty, "!…" for an error. */
const seen = (pages: readonly Page[], row: string, column: string) => {
  const result = resultOf(pages, pages.find((page) => page.id === row)!, { id: column }, TODAY);
  return result.kind === "error" ? `!${result.message}` : result.kind === "empty" ? null : result.kind === "bool" ? result.yes : result.text;
};
/** [the linked rows that are there, the ones in the trash], through a column of `database`, own or other side. */
const links = (pages: readonly Page[], row: string, database: string, column: string) => {
  const found = linkedRows(pages, pages.find((page) => page.id === row)!, columnOf(pages, database, column)!);
  return [found.alive.map((page) => page.id), found.trashed.map((page) => page.id)];
};

/**
 * Items (Rate), Customers and Jobs. A job links to one customer (shown there as "Jobs") and one item
 * (hidden there). tea ₹10.50 × 2 = ₹21 and rice ₹60 × 1 = ₹60, both for ravi: ₹81.
 */
const shop = (notes: Notebook) =>
  Effect.gen(function* () {
    const [items, customers, jobs] = [uuid(), uuid(), uuid()];
    for (const [id, title] of [[items, "Items"], [customers, "Customers"], [jobs, "Jobs"]] as const) {
      yield* notes.createDatabase(id, null);
      yield* notes.update(id, { title });
    }
    let pages = yield* notes.list;
    const { tabs } = schemaOf(pages, items);
    const name = (id: string) => schemaOf(pages, id).columns[0]!;
    const columns: Record<string, Column[]> = {
      [items]: [name(items), { id: "rate", name: "Rate", type: "number", format: "rupees" }],
      [customers]: [
        name(customers),
        { id: "total", name: "Total", type: "formula", formula: "sum({customer}.{amount})" },
        { id: "count", name: "Count", type: "formula", formula: "count({customer})" },
        { id: "units", name: "Units", type: "formula", formula: "sum({customer}.{paid})" },
      ],
      [jobs]: [
        name(jobs),
        { id: "customer", name: "Customer", type: "relation", target: customers, back: "Jobs" },
        { id: "item", name: "Item", type: "relation", target: items, back: null },
        { id: "qty", name: "Qty", type: "number" },
        { id: "paid", name: "Paid", type: "number" },
        { id: "amount", name: "Amount", type: "formula", formula: "{qty} * {item}.{rate}" },
        { id: "who", name: "Who", type: "formula", formula: `{customer}.{${name(customers).id}}` },
        { id: "broken", name: "Broken", type: "formula", formula: "{paid} +" }, // Stored as it is, though it cannot be read.
      ],
    };
    // Customers first: its formulas name a link that is not there yet, and are stored all the same.
    for (const id of [items, customers, jobs]) yield* notes.setSchema(id, { tabs, columns: columns[id]! });
    const [tea, ravi, job] = [items, customers, jobs].map((id) => rowsOf(pages, id)[0]!.id) as [string, string, string];
    const [rice, job2] = [uuid(), uuid()];
    yield* notes.create(rice, items);
    yield* notes.create(job2, jobs);
    for (const [id, title] of [[tea, "tea"], [rice, "rice"], [ravi, "ravi"], [job, "job"], [job2, "job2"]] as const) yield* notes.update(id, { title });
    yield* notes.setCell(tea, "rate", 10.5);
    yield* notes.setCell(rice, "rate", 60);
    yield* notes.setCell(job, "qty", 2);
    yield* notes.setCell(job2, "qty", 1);
    yield* notes.setLink(job, "customer", ravi, true);
    yield* notes.setLink(job, "item", tea, true);
    yield* notes.setLink(job2, "customer", ravi, true);
    pages = yield* notes.setLink(job2, "item", rice, true);
    return { pages, items, customers, jobs, tea, rice, ravi, job, job2 };
  });

test("setLink adds or removes one link and leaves the rest of the list alone", () =>
  withNotebook((notes) =>
    Effect.gen(function* () {
      const { items, customers, jobs, tea, rice, ravi, job, job2, ...made } = yield* shop(notes);
      let pages = made.pages;
      expect(propsOf(pages, job)).toEqual({ qty: 2, customer: [ravi], item: [tea] });
      expect([seen(pages, job, "amount"), seen(pages, ravi, "total"), seen(pages, ravi, "count"), seen(pages, job, "who")]).toEqual(["₹21", "₹81", "2", "ravi"]);
      expect(links(pages, job, jobs, "customer")).toEqual([[ravi], []]);
      expect(links(pages, ravi, customers, "customer")).toEqual([[job, job2], []]);
      expect(links(pages, rice, items, "item")).toEqual([[job2], []]); // The hidden other side works too.
      expect(seen(pages, job, "broken")).toBe("!The formula stops too early");
      expect(yield* hits(notes, ravi)).toEqual([]); // Links are ids, and no search text.

      // Twice, or taking away one that is not there: nothing is written, not even the time.
      const same = JSON.stringify(pages);
      expect(JSON.stringify(yield* notes.setLink(job, "item", tea, true))).toBe(same);
      expect(JSON.stringify(yield* notes.setLink(job, "item", rice, false))).toBe(same);

      // A second link is added after the first; one in the trash stays in the list through later edits.
      yield* notes.setLink(job, "item", rice, true);
      pages = yield* notes.trash(rice);
      expect(links(pages, job, jobs, "item")).toEqual([[tea], [rice]]);
      expect(yield* refusal(notes, notes.setLink(job2, "item", rice, true))).toContain("is in the trash");
      const dal = uuid();
      yield* notes.create(dal, items);
      pages = yield* notes.setLink(job, "item", dal, true);
      expect(propsOf(pages, job).item).toEqual([tea, rice, dal]);
      pages = yield* notes.setLink(job, "item", tea, false);
      expect(propsOf(pages, job).item).toEqual([rice, dal]);
      // The picker offers Remove for a link to a row in the trash, and for one that is gone for good.
      pages = yield* notes.setLink(job, "item", rice, false);
      expect(propsOf(pages, job).item).toEqual([dal]);
      yield* notes.remove(rice);
      pages = yield* notes.setLink(job2, "item", rice, false);
      expect(propsOf(pages, job2)).toEqual({ qty: 1, customer: [ravi] }); // An empty list leaves no key behind.

      // What is refused, each time with nothing changed.
      expect(yield* refusal(notes, notes.setLink(job, "customer", tea, true))).toContain("not in the database that Customer links to");
      expect(yield* refusal(notes, notes.setLink(job, "customer", jobs, true))).toContain("not in the database");
      expect(yield* refusal(notes, notes.setLink(job, "customer", uuid(), true))).toContain("no longer exists");
      expect(yield* refusal(notes, notes.setLink(job, "qty", ravi, true))).toContain("link column no longer exists");
      expect(yield* refusal(notes, notes.setLink(job, "amount", ravi, true))).toContain("link column no longer exists");
      expect(yield* refusal(notes, notes.setLink(jobs, "customer", ravi, true))).toContain("not a row");
      expect(yield* refusal(notes, notes.setLink(uuid(), "customer", ravi, false))).toContain("no longer exists");
      expect(yield* refusal(notes, notes.setCell(job, "customer", [ravi]))).toContain("Customer is a link column");
      expect(yield* refusal(notes, notes.setCell(job, "customer", null))).toContain("Customer is a link column");
      expect(yield* refusal(notes, notes.setCell(job, "amount", 5))).toContain("Amount is a formula");
      expect(yield* refusal(notes, notes.setCell(job, "amount", null))).toContain("Amount is a formula");

      // A job in the trash: no new link, but its link can still be removed from the customer's side.
      yield* notes.trash(job);
      expect(yield* refusal(notes, notes.setLink(job, "item", tea, true))).toContain("in the trash");
      pages = yield* notes.setLink(job, "customer", ravi, false);
      expect(propsOf(pages, job)).toEqual({ qty: 2, item: [dal] });
      // Not while the whole database is in the trash.
      yield* notes.trash(jobs);
      expect(yield* refusal(notes, notes.setLink(job2, "customer", ravi, false))).toContain("in the trash");
      expect(yield* refusal(notes, notes.setLink(job, "item", dal, false))).toContain("in the trash");
    }),
  ));

test("setSchema refuses every change that would lose links or blank a formula, and writes nothing", () =>
  withNotebook((notes) =>
    Effect.gen(function* () {
      const { pages, items, customers, jobs, job, job2 } = yield* shop(notes);
      const top = pages.find((page) => page.schema == null && page.props == null)!.id;
      const schema = schemaOf(pages, jobs);
      /** The Jobs columns with one of them changed, left out (null) or added. */
      const change = (id: string, next: Partial<Column> | null, from = schema) => ({
        ...from,
        columns: from.columns.flatMap((column) => (column.id !== id ? [column] : next ? [{ ...column, ...next } as Column] : [])),
      });
      const refused = (next: DatabaseSchema, id = jobs) => refusal(notes, notes.setSchema(id, next));
      const formula = { type: "formula", formula: "1" } as const;
      const link = { type: "relation", target: items, back: null } as const;

      // Into a formula or a link only while no row holds a value, rows in the trash included.
      expect(yield* refused(change("qty", formula))).toContain("Qty has values in 2 rows");
      expect(yield* refused(change("qty", link))).toContain("cannot become a link column");
      yield* notes.trash(job);
      yield* notes.trash(job2);
      expect(yield* refused(change("qty", formula))).toContain("Qty has values in 2 rows");
      yield* notes.restore(job);
      yield* notes.restore(job2);
      // The same for an id that is not a column now but still has values: only the column itself comes back.
      const without = change("amount", null, change("qty", null));
      yield* notes.setSchema(jobs, without);
      const back = (column: Column) => ({ ...without, columns: [...without.columns, column] });
      const other = "Qty has values of another kind in 2 rows (rows in the trash count too). Add a new column.";
      expect(yield* refused(back({ id: "qty", name: "Qty", ...formula }))).toContain(other);
      expect(yield* refused(back({ id: "qty", name: "Qty", ...link }))).toContain(other);
      // Deleting a column and adding one with its id is no way around the refusals: what is stored must be of the new kind.
      for (const type of ["text", "url", "date", "select", "multi", "checkbox"] as const) expect(yield* refused(back({ id: "qty", name: "Qty", type }))).toContain(other);
      const dropped = change("customer", null);
      const again = (column: Partial<Column>) => ({ ...dropped, columns: [...dropped.columns, { id: "customer", name: "Customer", ...column } as Column] });
      yield* notes.setSchema(jobs, dropped);
      for (const type of ["text", "number", "select", "checkbox"] as const)
        expect(yield* refused(again({ type }))).toContain("Customer has values of another kind in 2 rows"); // Links must not become text that setCell then writes over.
      expect(yield* refused(again({ type: "multi" }))).toContain("Customer has values of another kind in 2 rows"); // Lists, but of rows.
      expect(yield* refused(again({ type: "relation", target: items, back: null }))).toContain("Customer has values of another kind in 2 rows"); // Another target.
      expect(yield* refused(again(formula))).toContain("Customer has values of another kind in 2 rows");
      expect(propsOf(yield* notes.setSchema(jobs, schema), job).qty).toBe(2);
      // A column without a value in any row can become a formula, and then stays one.
      const spare = { ...schema, columns: [...schema.columns, { id: "spare", name: "Spare", type: "number" } as Column] };
      yield* notes.setSchema(jobs, spare);
      expect(schemaOf(yield* notes.setSchema(jobs, change("spare", formula, spare)), jobs).columns.at(-1)).toMatchObject(formula);
      expect(yield* refused(spare)).toContain("Spare is a formula column, which keeps its type");
      yield* notes.setSchema(jobs, schema);

      // A formula or a link never becomes another type, and a link keeps its database.
      expect(yield* refused(change("amount", { type: "number" }))).toContain("Amount is a formula column, which keeps its type");
      expect(yield* refused(change("amount", link))).toContain("keeps its type");
      expect(yield* refused(change("customer", { type: "text" }))).toContain("Customer is a link column, which keeps its type");
      expect(yield* refused(change("customer", formula))).toContain("keeps its type");
      expect(yield* refused(change("customer", { target: items }))).toContain("cannot link to another database");
      // A new link goes to another database.
      const added = (column: Column) => ({ ...schema, columns: [...schema.columns, column] });
      expect(yield* refused(added({ id: "own", name: "Own", type: "relation", target: jobs, back: null }))).toContain("not to its own");
      expect(yield* refused(added({ id: "page", name: "Page", type: "relation", target: top, back: null }))).toContain("this page is not one");
      expect(yield* refused(added({ id: "long", name: "Long", type: "formula", formula: `1${" + 1".repeat(500)}` }))).toContain("longer than 2,000 characters");

      // The type of a column that a formula uses, in any database, also one that cannot be read right now.
      const rate = schemaOf(pages, items);
      expect(yield* refused({ ...rate, columns: rate.columns.map((column) => (column.id === "rate" ? { ...column, type: "text" as const } : column)) }, items)).toContain(
        "Rate is used by the formula Amount in Jobs, so its type cannot be changed",
      );
      expect(yield* refused(change("qty", { type: "text" }))).toContain("Qty is used by the formula Amount in Jobs");
      expect(yield* refused(change("paid", { type: "text" }))).toContain("Paid is used by the formula Units in Customers");
      expect(yield* refused(change("paid", { type: "text" }, change("customer", null)))).toContain("Paid is used by the formula Units in Customers"); // Its link deleted in the same save.
      yield* notes.setSchema(jobs, change("customer", null));
      expect(yield* refused(change("paid", { type: "text" }, change("customer", null)))).toContain("Paid is used by the formula Units in Customers"); // Or before: Undo would bring a broken total back.
      yield* notes.setSchema(jobs, schema);
      const customersNow = schemaOf(yield* notes.list, customers);
      yield* notes.setSchema(customers, { ...customersNow, columns: customersNow.columns.filter((column) => column.id !== "units") });
      expect(yield* refused(change("paid", { type: "text" }))).toContain("Paid is used by the formula Broken in Jobs");
      yield* notes.trash(customers);
      expect(yield* refused(change("qty", { type: "text" }))).toContain("Qty is used by the formula Amount");
      // With the formulas that use it deleted in the same save, the type may change.
      const after = yield* notes.setSchema(jobs, change("paid", { type: "text" }, change("broken", null, change("amount", null, change("qty", { type: "text" })))));
      expect(propsOf(after, job).qty).toBe("2");
    }),
  ));

test("what happens to links and formulas when rows and databases are deleted and restored", () =>
  withNotebook((notes) =>
    Effect.gen(function* () {
      const { items, customers, jobs, tea, rice, ravi, job, job2 } = yield* shop(notes);
      const totals = (pages: readonly Page[]) => [seen(pages, ravi, "total"), seen(pages, ravi, "count")];

      // A column renamed: the formula shows the new name, nothing else changes.
      const rate = schemaOf(yield* notes.list, items);
      let pages = yield* notes.setSchema(items, { ...rate, columns: rate.columns.map((column) => (column.id === "rate" ? { ...column, name: "Price" } : column)) });
      expect(toNames(pages, jobs, "{qty} * {item}.{rate}")).toBe("[Qty] * [Item].[Price]");
      expect(totals(pages)).toEqual(["₹81", "2"]);

      // A linked row to the trash: its name goes, what pulls from it says so, restore heals.
      pages = yield* notes.trash(rice);
      expect(links(pages, job2, jobs, "item")).toEqual([[], [rice]]);
      expect(seen(pages, job2, "amount")).toBe("!Linked row is in the trash");
      expect(totals(pages)).toEqual(["!Linked row is in the trash", "2"]);
      pages = yield* notes.restore(rice);
      expect([links(pages, job2, jobs, "item"), totals(pages)]).toEqual([[[rice], []], ["₹81", "2"]]);

      // A job to the trash drops out of its customer's total and count.
      pages = yield* notes.trash(job2);
      expect([links(pages, ravi, customers, "customer"), totals(pages)]).toEqual([[[job], []], ["₹21", "1"]]);
      pages = yield* notes.restore(job2);
      expect([links(pages, ravi, customers, "customer"), totals(pages)]).toEqual([[[job, job2], []], ["₹81", "2"]]);

      // The whole target database to the trash: links hidden, formulas say so, restore heals both.
      pages = yield* notes.trash(customers);
      expect(links(pages, job, jobs, "customer")).toEqual([[], []]);
      expect(seen(pages, job, "who")).toBe("!The linked database is in the trash");
      pages = yield* notes.restore(customers);
      expect([links(pages, job, jobs, "customer"), seen(pages, job, "who"), totals(pages)]).toEqual([[[ravi], []], "ravi", ["₹81", "2"]]);
      // And from the other side, with Jobs in the trash.
      pages = yield* notes.trash(jobs);
      expect(columnsOf(pages, customers).map((column) => column.id)).not.toContain("customer");
      expect(seen(pages, ravi, "total")).toBe("!The linked database is in the trash");
      pages = yield* notes.restore(jobs);
      expect(totals(pages)).toEqual(["₹81", "2"]);

      // A row deleted forever: its id stays but is ignored, the pulled value is empty and counted as empty.
      yield* notes.trash(rice);
      pages = yield* notes.remove(rice);
      expect(propsOf(pages, job2).item).toEqual([rice]);
      expect([links(pages, job2, jobs, "item"), seen(pages, job2, "amount")]).toEqual([[[], []], null]);
      expect(resultOf(pages, pages.find((page) => page.id === ravi)!, { id: "total" }, TODAY)).toMatchObject({ text: "₹21", note: "1 of 2 linked rows is empty" });

      // A row waits for its database, then goes back to its place.
      yield* notes.trash(tea);
      yield* notes.trash(items);
      expect(yield* refusal(notes, notes.restore(tea))).toContain("restore its database");
      yield* notes.restore(items);
      pages = yield* notes.restore(tea);
      expect(pages.find((page) => page.id === tea)!.parent).toBe(items);

      // Before, a restore could move it to the top level. There it is no longer a row.
      pages = pages.map((page) => (page.id === tea ? { ...page, parent: null } : page));
      expect(propsOf(pages, job).item).toEqual([tea]);
      expect([links(pages, job, jobs, "item"), seen(pages, job, "amount")]).toEqual([[[], []], null]);

      // The target database deleted forever: the link column says so, and can be deleted.
      yield* notes.trash(customers);
      pages = yield* notes.remove(customers);
      expect(seen(pages, job, "who")).toBe("!The linked database was deleted");
      expect(links(pages, job, jobs, "customer")).toEqual([[], []]);
      const left = schemaOf(pages, jobs);
      pages = yield* notes.setSchema(jobs, { ...left, columns: left.columns.filter((column) => column.id !== "customer" && column.id !== "who") });
      expect(columnsOf(pages, jobs).map((column) => column.id)).not.toContain("customer");
    }),
  ));

test("a deleted column comes back with Undo, links included, and other schema edits leave links alone", () =>
  withNotebook((notes) =>
    Effect.gen(function* () {
      const { items, customers, jobs, tea, ravi, job, job2, ...made } = yield* shop(notes);
      const schema = schemaOf(made.pages, jobs);
      const without = (id: string) => ({ ...schema, columns: schema.columns.filter((column) => column.id !== id) });
      const values = [propsOf(made.pages, job), propsOf(made.pages, job2)];

      // Renames, order, tabs, format and the other side's name: every link stays as it is.
      const edited = {
        tabs: { ...schema.tabs, table: { ...schema.tabs.table, sort: { column: "qty", desc: true } } },
        columns: [schema.columns[0]!, ...schema.columns.slice(1).reverse().map((column) => ({ ...column, name: `${column.name}!`, ...(column.type === "relation" && { back: column.back ? null : "Sold in" }), ...(column.id === "amount" && { format: "plain" as const }) }))],
      };
      let pages = yield* notes.setSchema(jobs, edited);
      expect([propsOf(pages, job), propsOf(pages, job2)]).toEqual(values);
      expect(columnsOf(pages, items).at(-1)).toMatchObject({ id: "item", name: "Sold in", hidden: false });
      expect(columnsOf(pages, customers).at(-1)).toMatchObject({ id: "customer", name: "Jobs", hidden: true }); // Hidden: named after the database.
      expect([seen(pages, job, "amount"), seen(pages, ravi, "total")]).toEqual(["21", "81"]);
      pages = yield* notes.setSchema(jobs, schema);

      // A column a formula uses is deleted: the formula says so. Undo heals it.
      pages = yield* notes.setSchema(jobs, without("qty"));
      expect([seen(pages, job, "amount"), seen(pages, ravi, "total")]).toEqual(["!A column was deleted", "!A column was deleted"]);
      pages = yield* notes.setSchema(jobs, schema);
      expect([seen(pages, job, "amount"), seen(pages, ravi, "total")]).toEqual(["₹21", "₹81"]);

      // A link column deleted: both sides go. Undo brings both back with every link.
      pages = yield* notes.setSchema(jobs, without("customer"));
      expect(columnsOf(pages, jobs).map((column) => column.id)).not.toContain("customer");
      expect(columnsOf(pages, customers).map((column) => column.id)).not.toContain("customer");
      expect([seen(pages, ravi, "total"), seen(pages, job, "who")]).toEqual(["!A column was deleted", "!A column was deleted"]);
      pages = yield* notes.setSchema(jobs, schema);
      expect([propsOf(pages, job), propsOf(pages, job2)]).toEqual(values);
      expect([links(pages, job, jobs, "customer"), links(pages, ravi, customers, "customer")]).toEqual([[[ravi], []], [[job, job2], []]]);
      expect([seen(pages, ravi, "total"), seen(pages, job, "who")]).toEqual(["₹81", "ravi"]);

      // Undo must also work when the linked database went to the trash meanwhile, or is gone for good.
      yield* notes.setSchema(jobs, without("item"));
      yield* notes.trash(items);
      pages = yield* notes.setSchema(jobs, schema);
      expect(seen(pages, job, "amount")).toBe("!The linked database is in the trash");
      yield* notes.setSchema(jobs, without("item"));
      yield* notes.remove(items);
      pages = yield* notes.setSchema(jobs, schema);
      expect(propsOf(pages, job).item).toEqual([tea]);
      expect(seen(pages, job, "amount")).toBe("!The linked database was deleted");

      // Undo of every other kind of column, also a Select whose stored choice is no longer among its choices.
      const kinds: Column[] = [
        { id: "k-text", name: "T", type: "text" },
        { id: "k-url", name: "U", type: "url" },
        { id: "k-date", name: "D", type: "date" },
        { id: "k-check", name: "C", type: "checkbox" },
        { id: "k-select", name: "S", type: "select", choices: [{ id: "one", label: "One", colour: "grey" }, { id: "two", label: "Two", colour: "blue" }] },
        { id: "k-multi", name: "M", type: "multi", choices: [{ id: "one", label: "One", colour: "grey" }, { id: "two", label: "Two", colour: "blue" }] },
      ];
      const wide = { ...schema, columns: [...schema.columns, ...kinds] };
      yield* notes.setSchema(jobs, wide);
      const typed = { "k-text": "words", "k-url": "example.com", "k-date": "2026-12-20", "k-check": false, "k-select": "two", "k-multi": ["one", "two"] } as const;
      for (const [column, value] of Object.entries(typed)) yield* notes.setCell(job, column, value as string);
      yield* notes.setSchema(jobs, schema); // All six deleted, their values stay.
      const fewer = { ...wide, columns: wide.columns.map((column) => (column.choices ? { ...column, choices: column.choices.slice(0, 1) } : column)) };
      pages = yield* notes.setSchema(jobs, fewer);
      expect(propsOf(pages, job)).toEqual({ ...values[0], ...typed });
      pages = yield* notes.setSchema(jobs, schema);
      pages = yield* notes.setSchema(jobs, wide);
      expect(propsOf(pages, job)).toEqual({ ...values[0], ...typed });
      pages = yield* notes.setSchema(jobs, schema);
    }),
  ));

test("opening changes nothing: a notebook with only the stage 2 columns keeps its bytes, and old values read back the same beside the new columns", async () => {
  const folder = mkdtempSync(join(tmpdir(), "daftar-db-"));
  const file = join(folder, "notes.db");
  const session = <A>(use: (notes: Notebook) => Effect.Effect<A, unknown>) => Effect.runPromise(Effect.scoped(Effect.flatMap(openNotebook(folder), use)));
  const hash = () => createHash("sha256").update(readFileSync(file)).digest("hex");
  const [other, row2] = [uuid(), uuid()];
  try {
    // A notebook as stage 2 wrote it: one column of each of its 8 types, each with a value.
    const made = await session((notes) =>
      Effect.gen(function* () {
        const pages = yield* notes.createDatabase(DB, null);
        const start = schemaOf(pages, DB);
        const [name, status, date] = start.columns as [Column, Column, Column];
        const columns: Column[] = [
          name,
          status,
          date,
          { id: "text", name: "Text", type: "text" },
          { id: "number", name: "Number", type: "number", format: "rupees" },
          { id: "multi", name: "Multi", type: "multi", choices: status.choices! },
          { id: "check", name: "Check", type: "checkbox" },
          { id: "url", name: "URL", type: "url" },
        ];
        yield* notes.setSchema(DB, { ...start, columns });
        const row = rowsOf(pages, DB)[0]!.id;
        yield* notes.update(row, { title: "Old row" });
        const values: Record<string, Exclude<Parameters<Notebook["setCell"]>[2], null>> = {
          [status.id]: status.choices![1]!.id,
          [date.id]: "2026-12-20",
          text: "words",
          number: 1180.1,
          multi: [status.choices![0]!.id, status.choices![2]!.id],
          check: true,
          url: "example.com",
        };
        for (const [column, value] of Object.entries(values)) yield* notes.setCell(row, column, value);
        return { row, columns, values, schema: schemaOf(yield* notes.list, DB) };
      }),
    );
    const before = hash();
    const listed = await session((notes) => notes.list);
    expect(hash()).toBe(before);
    expect(readdirSync(folder)).toEqual(["notes.db"]); // No backup, no journal left behind.
    expect(propsOf(listed, made.row)).toEqual(made.values);

    // The new columns beside the old ones: every old value reads back the same.
    const { link } = await session((notes) =>
      Effect.gen(function* () {
        yield* notes.createDatabase(other, null);
        yield* notes.create(row2, DB);
        const link: Column = { id: "link", name: "Link", type: "relation", target: other, back: "Back" };
        const pages = yield* notes.setSchema(DB, { ...made.schema, columns: [...made.columns, link, { id: "f", name: "F", type: "formula", formula: "{number} * 2" }] });
        expect(propsOf(pages, made.row)).toEqual(made.values);
        expect(made.columns.slice(1).every((column) => fits(propsOf(pages, made.row)[column.id], column))).toBe(true);
        expect(seen(pages, made.row, "f")).toBe("₹2,360.2");
        expect(yield* hits(notes, "words")).toEqual([made.row]);
        return { link };
      }),
    );
    expect(readdirSync(folder)).toEqual(["notes.db"]);

    // Straight into the file, as only another program could: a list with a double and an unknown id,
    // a value that is no list, and a formula longer than is allowed now.
    const db = new Database(file);
    expect(db.query<{ user_version: number }, []>("PRAGMA user_version").get()!.user_version).toBe(4);
    const stored = (id: string, column: "props" | "schema") => JSON.parse(db.query<Record<string, string>, [string]>(`SELECT ${column} FROM page WHERE id = ?`).get(id)![column]!);
    expect([stored(DB, "schema").v, stored(made.row, "props").v]).toEqual([1, 1]);
    const [r1, r2] = db.query<{ id: string }, [string]>("SELECT id FROM page WHERE parent = ? ORDER BY position").all(other).map((each) => each.id).concat(uuid()) as [string, string];
    db.run("INSERT INTO page (id, parent, position, title, icon, doc, text, created_at, updated_at, props) VALUES (?, ?, 9, 'second', 'doc', ?, '', 1, 1, ?)", [r2, other, EMPTY_DOC, writeProps({})]);
    db.run("UPDATE page SET props = ? WHERE id = ?", [writeProps({ ...made.values, link: [r1, r1, "ghost", r2] }), made.row]);
    db.run("UPDATE page SET props = ? WHERE id = ?", [writeProps({ link: "not a list" }), row2]);
    const unreadable = { [uuid()]: '{"v":2,"values":{"link":["kept"]}}', [uuid()]: '{"v":1,"values":', [uuid()]: '{"v":1,"values":[]}' };
    for (const [id, props] of Object.entries(unreadable))
      db.run("INSERT INTO page (id, parent, position, title, icon, doc, text, created_at, updated_at, props) VALUES (?, ?, 9, 'newer', 'doc', ?, '', 1, 1, ?)", [id, DB, EMPTY_DOC, props]);
    const long = `1${" + 1".repeat(600)}`;
    const columns: Column[] = [...made.columns, link, { id: "f", name: "F", type: "formula", formula: long }];
    db.run("UPDATE page SET schema = ? WHERE id = ?", [writeSchema({ ...made.schema, columns }), DB]);
    db.close();

    await session((notes) =>
      Effect.gen(function* () {
        let pages = yield* notes.list;
        expect(links(pages, made.row, DB, "link")).toEqual([[r1, r2], []]); // The double counts once, the unknown id not at all.
        // Removing takes every copy of that one id; the unknown id and the order of the rest stay.
        pages = yield* notes.setLink(made.row, "link", r1, false);
        expect(propsOf(pages, made.row)).toEqual({ ...made.values, link: ["ghost", r2] });
        pages = yield* notes.setLink(made.row, "link", r1, true);
        expect(propsOf(pages, made.row).link).toEqual(["ghost", r2, r1]);
        pages = yield* notes.setLink(made.row, "link", "ghost", false);
        expect(propsOf(pages, made.row).link).toEqual([r2, r1]);
        // A value that is no list is never written over.
        expect(yield* refusal(notes, notes.setLink(row2, "link", r1, true))).toContain("cannot be read");
        expect(yield* refusal(notes, notes.setLink(row2, "link", r1, false))).toContain("cannot be read");
        // Values this app cannot read at all (a newer format, a cut-off write) are left alone too.
        for (const id of Object.keys(unreadable)) {
          expect(yield* refusal(notes, notes.setLink(id, "link", r1, true))).toContain("values cannot be read");
          expect(yield* refusal(notes, notes.setLink(id, "link", "kept", false))).toContain("values cannot be read");
        }

        // The old long formula shows its error and does not block other edits; only changing it is checked.
        expect(seen(pages, made.row, "f")).toBe("!Longer than 2,000 characters");
        const rename = (formula: string) => ({ ...made.schema, columns: columns.map((column) => (column.id === "f" ? { ...column, name: "Renamed", formula } : column)) });
        pages = yield* notes.setSchema(DB, rename(long));
        expect(schemaOf(pages, DB).columns.at(-1)).toMatchObject({ name: "Renamed", formula: long });
        expect(yield* refusal(notes, notes.setSchema(DB, rename(`${long} + 1`)))).toContain("longer than 2,000 characters");
        pages = yield* notes.setSchema(DB, rename("{number} + 1"));
        expect(seen(pages, made.row, "f")).toBe("₹1,181.1");
        expect(propsOf(pages, made.row)).toEqual({ ...made.values, link: [r2, r1] });
        expect(propsOf(pages, row2)).toEqual({ link: "not a list" });
      }),
    );
    // A linked database made by a newer Daftar shows no rows here, so none is added; one can still be taken away.
    const newer = new Database(file);
    newer.run("UPDATE page SET schema = '{\"v\":99}' WHERE id = ?", [other]);
    newer.close();
    await session((notes) =>
      Effect.gen(function* () {
        const pages = yield* notes.setLink(made.row, "link", r1, false);
        expect(propsOf(pages, made.row).link).toEqual([r2]);
        expect(yield* refusal(notes, notes.setLink(made.row, "link", r1, true))).toContain("cannot be shown");
      }),
    );
    const end = new Database(file, { readonly: true });
    expect(end.query<{ user_version: number }, []>("PRAGMA user_version").get()!.user_version).toBe(4);
    end.close();
    expect(readdirSync(folder)).toEqual(["notes.db"]);
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test("a row whose values cannot be read is never written over, by a cell or by a column change", async () => {
  const folder = mkdtempSync(join(tmpdir(), "daftar-db-"));
  const opened = <A>(use: (notes: Notebook) => Effect.Effect<A, unknown>) => Effect.runPromise(Effect.scoped(Effect.flatMap(openNotebook(folder), use)));
  const { pages, customers, ravi } = await opened(shop);
  const number = (id: string): Column => ({ id, name: id, type: "number" });
  const schema = schemaOf(pages, customers);
  for (const props of [`{"v":99,"values":{"note":"precious"}}`, `{"v":1,"values":{"a":1,"b":"cut off`]) {
    const db = new Database(databaseIn(folder));
    db.run("UPDATE page SET props = ? WHERE id = ?", [props, ravi]);
    db.close();
    await opened((notes) =>
      Effect.gen(function* () {
        const now = Effect.map(notes.list, (all) => all.find((page) => page.id === ravi)!.props);
        yield* notes.setSchema(customers, { ...schema, columns: [...schema.columns, number(`n${props.length}`)] });
        expect(yield* now).toBe(props);
        expect(yield* refusal(notes, notes.setCell(ravi, `n${props.length}`, 5))).toContain("cannot be read");
        expect(yield* now).toBe(props);
      }),
    );
  }
  // Nobody can say what such a row, here one in the trash, holds in a column, so no column changes its type. As a link or a formula it could never go back.
  await opened((notes) =>
    Effect.gen(function* () {
      let list = yield* notes.trash(ravi);
      const now = (id: string) => list.find((page) => page.id === id)!;
      const before = schemaOf(list, customers);
      const id = before.columns.at(-1)!.id;
      const as = (next: Partial<Column>) => ({ ...before, columns: before.columns.map((column) => (column.id === id ? { ...column, ...next } : column)) });
      const items = list.find((page) => page.schema != null && page.id !== customers)!.id;
      for (const next of [{ type: "text" }, { type: "formula", formula: "1" }, { type: "relation", target: items, back: null }] as const)
        expect(yield* refusal(notes, notes.setSchema(customers, as(next)))).toContain(`1 row of this database cannot be read (rows in the trash count too), so ${id} keeps its type`);
      const kept = now(ravi).props;
      list = yield* notes.setSchema(customers, { ...as({ name: "Renamed", format: "rupees" }), tabs: { ...before.tabs, table: { filter: {}, sort: { column: id, desc: true }, by: null } } });
      expect(schemaOf(list, customers).columns.at(-1)).toMatchObject({ name: "Renamed", format: "rupees" });
      list = yield* notes.setSchema(customers, { ...before, columns: before.columns.slice(0, -1) });
      list = yield* notes.setSchema(customers, before);
      expect([now(ravi).props, schemaOf(list, customers)]).toEqual([kept, before]);
    }),
  );
  rmSync(folder, { recursive: true });
});
