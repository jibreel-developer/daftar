import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import type { Column, DatabaseSchema, Page } from "./api.ts";
import { type Notebook, openNotebook } from "./notebook.ts";
import { addChoices, childrenOf, convert, fits, insideOf, isAlive, readProps, readSchema, rowsOf, writeProps } from "./pages.ts";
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
  const insert = db.prepare("INSERT INTO page (id, parent, position, title, icon, doc, text, created_at, updated_at, props) VALUES (?, ?, ?, ?, 'doc', ?, '', 1, 1, ?)");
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
