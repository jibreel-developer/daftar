import { afterEach, expect, setSystemTime, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import type { Cell, Change, Column, DatabaseSchema, Page } from "./api.ts";
import { columnsOf, linkedRows, trashedLinks } from "./links.ts";
import { databaseIn, type Notebook, openNotebook } from "./notebook.ts";
import { newSchema, pageById, readProps, readSchema, rowsOf, wordsOf, writeProps, writeSchema } from "./pages.ts";
import { EMPTY_DOC } from "./text.ts";

const uuid = () => crypto.randomUUID();
const withNotebook = <A>(use: (notes: Notebook, folder: string) => Effect.Effect<A, unknown>) => {
  const folder = mkdtempSync(join(tmpdir(), "daftar-history-"));
  return Effect.runPromise(Effect.scoped(Effect.flatMap(openNotebook(folder), (notes) => use(notes, folder)))).finally(() => rmSync(folder, { recursive: true }));
};

const START = Date.parse("2026-12-29T10:00:00Z");
let minutes = 0;
/** Moves the clock on, so the next edit of a title or the notes is an entry of its own, or not. */
const later = (by = 11) => void setSystemTime(START + (minutes += by) * 60_000);
afterEach(() => {
  minutes = 0;
  setSystemTime();
});

const note = (text: string) => JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
const schemaOf = (pages: readonly Page[], id: string) => readSchema(pageById(pages, id)!.schema) as DatabaseSchema;
const valueOf = (pages: readonly Page[], id: string, column: string) => readProps(pageById(pages, id)!.props)[column];
const refusal = (work: Effect.Effect<unknown, { message: string }>) => Effect.map(Effect.flip(work), (failed) => failed.message);
/** An entry in short: kind, old value, new value, and whether it can be restored. */
const brief = (entries: readonly Change[]) => entries.map(({ kind, was, now, restorable }) => [kind, was, now, restorable]);
const choice = (id: string) => ({ id, label: id.toUpperCase(), colour: "grey" as const });

/** Customers, and Jobs with a column of every type that stores something. Ravi and Asha, one job. */
const shop = (notes: Notebook) =>
  Effect.gen(function* () {
    later(0);
    const [customers, jobs, asha] = [uuid(), uuid(), uuid()];
    yield* notes.createDatabase(customers, null);
    let pages = yield* notes.createDatabase(jobs, null);
    const { tabs, columns: [name] } = schemaOf(pages, jobs);
    const columns: Column[] = [
      name!,
      { id: "text", name: "Text", type: "text" },
      { id: "url", name: "URL", type: "url" },
      { id: "number", name: "Number", type: "number", format: "rupees" },
      { id: "date", name: "Date", type: "date" },
      { id: "check", name: "Check", type: "checkbox" },
      { id: "select", name: "Select", type: "select", choices: ["a", "b", "c"].map(choice) },
      { id: "multi", name: "Multi", type: "multi", choices: ["a", "b", "c"].map(choice) },
      { id: "customer", name: "Customer", type: "relation", target: customers, back: "Jobs" },
      { id: "double", name: "Double", type: "formula", formula: "{number} * 2" },
    ];
    const schema: DatabaseSchema = { tabs, columns };
    yield* notes.setSchema(jobs, schema);
    yield* notes.create(asha, customers);
    const [ravi, job] = [rowsOf(pages, customers)[0]!.id, rowsOf(pages, jobs)[0]!.id];
    for (const [id, title] of [[ravi, "Ravi"], [asha, "Asha"], [job, "Job"]] as const) yield* notes.update(id, { title });
    pages = yield* notes.list;
    later();
    const as = (id: string, next: Partial<Column>): DatabaseSchema => ({ tabs, columns: columns.map((column) => (column.id === id ? { ...column, ...next } : column)) });
    const without = (id: string): DatabaseSchema => ({ tabs, columns: columns.filter((column) => column.id !== id) });
    return { pages, customers, jobs, ravi, asha, job, schema, as, without };
  });

/** What every row shows, as words, so a value that only changed its form (5 to "5") is no difference. Links are the other rows' ids. */
const shown = (pages: readonly Page[]) => {
  const cells = new Map<string, string[]>();
  for (const row of pages) {
    if (row.props == null || pageById(pages, row.parent)?.schema == null) continue;
    cells.set(`${row.id} title`, [row.title]);
    for (const column of columnsOf(pages, row.parent!)) {
      if (column.type === "title" || column.type === "formula") continue;
      const value = readProps(row.props)[column.id];
      const words = column.type === "relation" ? [...linkedRows(pages, row, column).alive, ...trashedLinks(pages, row, column)].map((page) => page.id).sort() : wordsIn(value, column);
      cells.set(`${row.id} ${column.id}`, words);
    }
  }
  return cells;
};
const wordsIn = (value: unknown, column: Column) => (column.type === "checkbox" ? (value === true ? ["yes"] : []) : wordsOf(value, column));

test("every way to write a row leaves an entry for each difference, and none without one", () =>
  withNotebook((notes) =>
    Effect.gen(function* () {
      const { jobs, customers, ravi, asha, job, schema, as, without } = yield* shop(notes);
      const used = new Set<string>();
      const entriesOf = (pages: readonly Page[]) =>
        Effect.map(
          Effect.forEach(pages.filter((page) => page.kind === "page"), (page) => Effect.map(notes.history(page.id), (found) => found.map((entry) => ({ page: page.id, entry })))),
          (all) => new Map(all.flat().map((each) => [each.entry.id, each])),
        );
      /** Runs one operation and holds what changed on screen against the entries it added. Returns how many there were. */
      const step = <K extends keyof Notebook & string>(name: K, ...args: Notebook[K] extends (...args: infer A) => unknown ? A : never) =>
        Effect.gen(function* () {
          later(); // So that no title is merged.
          used.add(name);
          const before = yield* notes.list;
          const known = yield* entriesOf(before);
          yield* (notes[name] as unknown as (...args: unknown[]) => Effect.Effect<unknown, Error>)(...args);
          const after = yield* notes.list;
          const added = [...(yield* entriesOf(after)).values()].filter(({ entry }) => !known.has(entry.id));
          const [old, now] = [shown(before), shown(after)];
          const expected: string[] = [];
          for (const [cell, words] of old) {
            const next = now.get(cell);
            if (!next) continue; // The row or the column is gone. That is no edit of the row.
            const [row, column] = cell.split(" ") as [string, string];
            const isLink = pageById(before, words[0] ?? next[0] ?? null) !== undefined;
            const here = isLink ? words.filter((id) => pageById(after, id)) : words; // Nor is a linked row that is gone.
            if (JSON.stringify(here) === JSON.stringify(next)) continue;
            const titles = (ids: readonly string[], not: readonly string[]) => ids.filter((id) => !not.includes(id)).map((id) => pageById(before, id)!.title);
            expected.push(JSON.stringify(isLink ? [row, column, titles(here, next), titles(next, here)] : [row, column, here, next]));
          }
          const recorded = added.filter(({ entry }) => entry.kind !== "notes").map(({ page, entry: { kind, column, was, now } }) => {
            const words = (value: Cell) => (kind === "title" ? [value] : kind === "link" ? (value === null ? [] : [value]) : wordsIn(value, column!));
            return JSON.stringify([page, column?.id ?? "title", words(was), words(now)]);
          });
          expect([name, ...recorded.sort()]).toEqual([name, ...expected.sort()]);
          return added.length;
        });

      const extra = uuid();
      expect(yield* step("create", extra, jobs)).toBe(0);
      expect(yield* step("createDatabase", uuid(), null)).toBe(0);
      expect(yield* step("update", job, { title: "Job  one" })).toBe(1);
      expect(yield* step("update", job, { title: " Job  one\n" })).toBe(0); // The same on one line.
      expect(yield* step("update", job, { icon: "sun", cover: "sand", favorite: true })).toBe(0);
      expect(yield* step("save", job, "Job two", EMPTY_DOC)).toBe(1);
      expect(yield* step("save", job, "Job three", note("नमस्ते"))).toBe(2);
      expect(yield* step("save", job, "Job three", note("नमस्ते"))).toBe(0);
      for (const [column, one, two] of [
        ["text", "क्षत्रिय", "x"], ["url", "example.com", "b.in"], ["number", 1180.1, 0], ["date", "2026-12-20", "2026-12-21"],
        ["select", "a", "b"], ["multi", ["a", "b"], ["b", "a"]],
      ] as Array<[string, Cell, Cell]>) {
        expect(yield* step("setCell", job, column, one)).toBe(1);
        expect(yield* step("setCell", job, column, one)).toBe(0);
        expect(yield* step("setCell", job, column, two)).toBe(1);
        expect(yield* step("setCell", job, column, null)).toBe(1);
        expect(yield* step("setCell", job, column, null)).toBe(0);
        expect(yield* step("setCell", job, column, one)).toBe(1);
      }
      expect(yield* step("setCell", job, "check", false)).toBe(0); // It was not ticked before either.
      expect(yield* step("setCell", job, "check", true)).toBe(1);
      expect(yield* step("setCell", job, "check", false)).toBe(1);
      expect(yield* step("setCell", job, "check", true)).toBe(1);
      expect(yield* step("setLink", job, "customer", ravi, true)).toBe(2);
      expect(yield* step("setLink", job, "customer", ravi, true)).toBe(0);
      expect(yield* step("setLink", job, "customer", asha, true)).toBe(2);
      expect(yield* step("setLink", job, "customer", ravi, false)).toBe(2);

      const newest = (yield* notes.history(job))[0]!;
      expect(yield* step("restoreChange", job, newest.id)).toBe(2);
      const title = (yield* notes.history(job)).find((entry) => entry.kind === "title")!;
      expect(yield* step("restoreChange", job, title.id)).toBe(1);

      expect(yield* step("setSchema", jobs, as("text", { name: "Renamed" }))).toBe(0);
      expect(yield* step("setSchema", jobs, { ...schema, widths: { text: 240 } })).toBe(0);
      expect(yield* step("setSchema", jobs, without("number"))).toBe(0);
      expect(yield* step("setSchema", jobs, schema)).toBe(0);
      expect(yield* step("setSchema", jobs, as("multi", { type: "select" }))).toBe(1); // Keeps A, loses B.
      expect(yield* step("setSchema", jobs, schema)).toBe(0);
      expect(yield* step("setSchema", jobs, as("select", { type: "text" }))).toBe(0); // The word stays.
      expect(yield* step("setSchema", jobs, schema)).toBe(0);
      for (const id of ["text", "url", "date", "select"]) {
        expect(yield* step("setSchema", jobs, as(id, { type: id === "date" ? "checkbox" : "number" }))).toBe(1);
        yield* step("setSchema", jobs, schema);
      }
      expect(yield* step("setSchema", jobs, as("check", { type: "text" }))).toBe(1);

      expect(yield* step("trash", asha)).toBe(0);
      expect(yield* step("save", asha, "Asha K", EMPTY_DOC)).toBe(1); // The last words typed before deleting.
      expect(yield* step("restore", asha)).toBe(0);
      const page = uuid();
      yield* step("create", page, null);
      expect(yield* step("move", page, job, null)).toBe(0);
      const [folder, outer, inside] = [uuid(), uuid(), uuid()];
      expect(yield* step("createFolder", folder, null)).toBe(0);
      expect(yield* step("createFolder", outer, null)).toBe(0);
      expect(yield* step("update", folder, { title: "A folder" })).toBe(0);
      // With a database in it, whose row has a history.
      const row = rowsOf(yield* notes.createDatabase(inside, folder), inside)[0]!.id;
      expect(yield* step("update", row, { title: "In a folder" })).toBe(1);
      expect(yield* step("move", folder, outer, null)).toBe(0);
      expect(yield* step("trash", folder)).toBe(0);
      expect(yield* step("restore", folder)).toBe(0);
      expect(brief(yield* notes.history(row))).toEqual([["title", "", "In a folder", true]]);
      expect(yield* refusal(notes.history(folder))).toContain("this is a folder, which has no history");
      expect(yield* refusal(notes.restoreChange(folder, 1))).toContain("this is a folder, which has no history");
      expect(yield* step("update", page, { title: "Not a row" })).toBe(0);
      expect(yield* step("save", page, "Still not a row", note("x"))).toBe(0);
      expect(yield* step("update", customers, { title: "People" })).toBe(0);
      yield* step("trash", asha);
      expect(yield* step("remove", asha)).toBe(0);
      // Her id is still in the list though it no longer shows. Taking that away is one entry, as only one row is left.
      const count = (yield* notes.history(job)).length;
      yield* notes.setLink(job, "customer", asha, false);
      expect(brief(yield* notes.history(job)).slice(0, -count)).toEqual([["link", "", null, false]]);

      // A new way to write has to be added above.
      const reads = ["folder", "inPlace", "unchanged", "list", "open", "search", "history"];
      expect([...used].sort()).toEqual(Object.keys(notes).filter((name) => !reads.includes(name)).sort());
    }).pipe(Effect.orDie),
  ));

test("titles, and notes, within ten minutes are one entry; a title back at its start leaves none", () =>
  withNotebook((notes) =>
    Effect.gen(function* () {
      const { job } = yield* shop(notes);
      const list = Effect.map(notes.history(job), brief);
      const [first] = yield* notes.history(job);
      expect(brief([first!])).toEqual([["title", "", "Job", true]]);

      const began = Date.now();
      yield* notes.save(job, "J", note("one"));
      later(5);
      yield* notes.save(job, "Ja", note("two"));
      later(4);
      yield* notes.update(job, { title: "Jab" });
      yield* notes.save(job, "Jab", note("three"));
      expect(yield* list).toEqual([["notes", null, null, false], ["title", "Job", "Jab", true], ["title", "", "Job", true]]);
      expect((yield* notes.history(job)).slice(0, 2).map((entry) => entry.time)).toEqual([began, began]);

      later(1); // Ten minutes after the entry began, though only one after the last edit.
      yield* notes.save(job, "Jabal", note("four"));
      expect((yield* list).map(([kind, was, now]) => [kind, was, now])).toEqual([
        ["notes", null, null], ["title", "Jab", "Jabal"], ["notes", null, null], ["title", "Job", "Jab"], ["title", "", "Job"],
      ]);
      later(2);
      yield* notes.update(job, { title: "Jab" }); // Back where this entry started.
      expect((yield* list).filter(([kind]) => kind === "title")).toEqual([["title", "Job", "Jab", true], ["title", "", "Job", true]]);

      // The same document in another order of keys is not an edit, and one that could not be read before is.
      later();
      const count = (yield* list).length;
      yield* notes.save(job, "Jab", `{"content":[{"content":[{"text":"four","type":"text"}],"type":"paragraph"}],"type":"doc"}`);
      expect((yield* list).length).toBe(count);
    }),
  ));

test("a clock that was set back does not merge every edit until it has caught up", () =>
  withNotebook((notes) =>
    Effect.gen(function* () {
      const { job } = yield* shop(notes);
      later(60);
      yield* notes.save(job, "Ahead", note("one"));
      later(-60);
      yield* notes.save(job, "Now", note("two"));
      expect(brief(yield* notes.history(job)).map(([kind, was, now]) => [kind, was, now])).toEqual([
        ["notes", null, null], ["title", "Ahead", "Now"], ["notes", null, null], ["title", "Job", "Ahead"], ["title", "", "Job"],
      ]);
    }),
  ));

test("the id of an entry that was merged away is never another entry's", () =>
  withNotebook((notes) =>
    Effect.gen(function* () {
      const { job } = yield* shop(notes);
      yield* notes.setCell(job, "number", 1);
      yield* notes.update(job, { title: "Typo" });
      const stale = (yield* notes.history(job))[0]!.id;
      yield* notes.update(job, { title: "Job" }); // That entry is gone.
      yield* notes.setCell(job, "number", 2);
      const before = [yield* notes.list, yield* notes.history(job)];
      expect(yield* refusal(notes.restoreChange(job, stale))).toContain("not in the row's history");
      expect([yield* notes.list, yield* notes.history(job)]).toEqual(before);
    }),
  ));

test("a stored document nobody can read does not stop saving", async () => {
  const folder = mkdtempSync(join(tmpdir(), "daftar-history-"));
  const opened = <A>(use: (notes: Notebook) => Effect.Effect<A, unknown>) => Effect.runPromise(Effect.scoped(Effect.flatMap(openNotebook(folder), use)));
  const { job, jobs } = await opened(shop);
  const db = new Database(databaseIn(folder));
  db.run("UPDATE page SET doc = '{bad' WHERE id = ?", [job]);
  db.run(`UPDATE page SET schema = '{"v":99}' WHERE id = ?`, [jobs]); // Nor does a database that cannot be shown.
  db.close();
  await opened((notes) =>
    Effect.gen(function* () {
      later();
      yield* notes.save(job, "Saved", note("x"));
      const entries = yield* notes.history(job);
      expect(brief(entries)).toEqual([["notes", null, null, false], ["title", "Job", "Saved", true], ["title", "", "Job", true]]);
    }),
  );
  rmSync(folder, { recursive: true });
});

test("a restored title is an entry of its own: never merged into, never merged away", () =>
  withNotebook((notes) =>
    Effect.gen(function* () {
      const { job } = yield* shop(notes);
      yield* notes.update(job, { title: "Wrong" });
      const [wrong] = yield* notes.history(job);
      yield* notes.restoreChange(job, wrong!.id); // Straight after the edit.
      expect(pageById(yield* notes.list, job)!.title).toBe("Job");
      yield* notes.update(job, { title: "Next" }); // And another straight after that.
      const entries = yield* notes.history(job);
      expect(brief(entries)).toEqual([["title", "Job", "Next", true], ["title", "Wrong", "Job", true], ["title", "Job", "Wrong", true], ["title", "", "Job", true]]);
      expect(entries.map((entry) => entry.restored)).toEqual([false, true, false, false]);
      yield* notes.update(job, { title: "Job" });
      expect(brief(yield* notes.history(job))).toEqual([["title", "Wrong", "Job", true], ["title", "Job", "Wrong", false], ["title", "", "Job", true]]);
    }),
  ));

test("a restored value goes through the same checks as a typed one, and search follows", () =>
  withNotebook((notes) =>
    Effect.gen(function* () {
      const { job, ravi, jobs, as, without, schema } = yield* shop(notes);
      yield* notes.setCell(job, "text", "क्षत्रिय");
      yield* notes.setCell(job, "text", "other");
      const [entry] = yield* notes.history(job);
      expect(entry).toMatchObject({ kind: "value", column: { id: "text", name: "Text", type: "text" }, was: "क्षत्रिय", now: "other", restorable: true });
      const pages = yield* notes.restoreChange(job, entry!.id);
      expect(valueOf(pages, job, "text")).toBe("क्षत्रिय");
      expect((yield* notes.search("क्षत्रिय")).map((hit) => hit.id)).toEqual([job]);
      expect(yield* notes.search("other")).toEqual([]);
      expect((yield* notes.history(job))[0]).toMatchObject({ was: "other", now: "क्षत्रिय", restored: true });
      expect(yield* refusal(notes.restoreChange(job, entry!.id))).toContain("already has this value");
      expect(yield* refusal(notes.restoreChange(ravi, entry!.id))).toContain("not in the row's history"); // Another row's entry.
      expect(yield* refusal(notes.restoreChange(job, 999))).toContain("not in the row's history");

      const can = Effect.map(notes.history(job), (all) => all.find((each) => each.id === entry!.id)!.restorable);
      yield* notes.setCell(job, "text", "third");
      expect(yield* can).toBe(true);
      yield* notes.setSchema(jobs, without("text"));
      expect(yield* can).toBe(false);
      expect(yield* refusal(notes.restoreChange(job, entry!.id))).toContain("column no longer exists");
      yield* notes.setSchema(jobs, schema); // Undo brings the column back.
      expect(yield* can).toBe(true);
      yield* notes.setSchema(jobs, as("text", { type: "url" }));
      expect(yield* can).toBe(false);
      expect(yield* refusal(notes.restoreChange(job, entry!.id))).toContain("type of Text was changed");
      yield* notes.setSchema(jobs, schema);
      yield* notes.trash(job);
      expect((yield* notes.history(job)).some((each) => each.restorable)).toBe(false); // Kept, to read only.
      expect(yield* refusal(notes.restoreChange(job, entry!.id))).toContain("in the trash");
      yield* notes.restore(job);
      yield* notes.restoreChange(job, entry!.id);

      // An entry holds the choices it uses, as they were. Restore asks for the choice as it is now.
      yield* notes.setCell(job, "multi", ["a", "b"]);
      yield* notes.setCell(job, "multi", ["b"]);
      const { id } = (yield* notes.history(job))[0]!;
      const find = Effect.map(notes.history(job), (all) => all.find((each) => each.id === id)!);
      expect((yield* find).column!.choices).toEqual(["a", "b"].map(choice));
      yield* notes.setSchema(jobs, as("multi", { choices: ["b", "c"].map(choice) }));
      expect(yield* find).toMatchObject({ was: ["a", "b"], restorable: false, column: { choices: ["a", "b"].map(choice) } });
      expect(yield* refusal(notes.restoreChange(job, id))).toContain("no longer fits");
      yield* notes.setSchema(jobs, schema);
      expect(valueOf(yield* notes.restoreChange(job, id), job, "multi")).toEqual(["a", "b"]);
    }),
  ));

test("a link is in the history of both rows and can be restored from either", () =>
  withNotebook((notes) =>
    Effect.gen(function* () {
      const { job, ravi, asha, jobs, customers, schema, without } = yield* shop(notes);
      const top = (id: string) => Effect.map(notes.history(id), ([entry]) => entry!);
      yield* notes.setLink(job, "customer", ravi, true);
      expect(yield* top(job)).toMatchObject({ kind: "link", was: null, now: "Ravi", restorable: true, column: { id: "customer", name: "Customer", target: customers } });
      expect(yield* top(ravi)).toMatchObject({ kind: "link", was: null, now: "Job", restorable: true, column: { id: "customer", name: "Jobs", target: jobs } });

      // From the other side: the link goes, and both rows say so.
      const added = yield* top(ravi);
      let pages = yield* notes.restoreChange(ravi, added.id);
      expect(valueOf(pages, job, "customer")).toBeUndefined();
      const [mine, theirs] = [yield* top(job), yield* top(ravi)];
      expect([mine, theirs]).toMatchObject([{ was: "Ravi", now: null, restored: true, restorable: true }, { was: "Job", now: null, restored: true, restorable: true }]);
      expect(yield* refusal(notes.restoreChange(ravi, added.id))).toContain("already as it was");
      pages = yield* notes.restoreChange(ravi, theirs.id);
      expect(valueOf(pages, job, "customer")).toEqual([ravi]);
      expect((yield* top(job)).now).toBe("Ravi");
      yield* notes.setLink(job, "customer", ravi, false);

      // Not while the column is deleted, or the other row is in the trash or gone. Trashing a row adds nothing.
      const [here, there] = [yield* top(job), yield* top(ravi)];
      const can = Effect.all([Effect.map(notes.history(job), (all) => all.find((each) => each.id === here.id)!.restorable), Effect.map(notes.history(ravi), (all) => all.find((each) => each.id === there.id)!.restorable)]);
      expect(yield* can).toEqual([true, true]);
      yield* notes.setSchema(jobs, without("customer"));
      expect(yield* can).toEqual([false, false]);
      expect(yield* refusal(notes.restoreChange(ravi, there.id))).toContain("link column no longer exists");
      yield* notes.setSchema(jobs, schema);
      expect(yield* can).toEqual([true, true]);
      const count = (yield* notes.history(job)).length;
      yield* notes.trash(ravi);
      expect(yield* can).toEqual([false, false]);
      expect(yield* refusal(notes.restoreChange(job, here.id))).toContain("in the trash");
      yield* notes.setLink(job, "customer", asha, true);
      const [withAsha] = yield* notes.history(job);
      yield* notes.remove(ravi);
      yield* notes.trash(asha);
      yield* notes.remove(asha);
      const left = yield* notes.history(job);
      expect(left.length).toBe(count + 1);
      expect(left.filter((each) => each.kind === "link").every((each) => !each.restorable)).toBe(true); // Also the one that added Asha.
      expect(left.map((each) => each.now)).toContain("Asha"); // Her name can still be read.
      expect(yield* refusal(notes.restoreChange(job, here.id))).toContain("linked row no longer exists");
      expect(yield* refusal(notes.restoreChange(job, withAsha!.id))).toContain("linked row no longer exists");
    }),
  ));

test("the other side without a name of its own goes by the title of its database", () =>
  withNotebook((notes) =>
    Effect.gen(function* () {
      const { job, ravi, jobs, as } = yield* shop(notes);
      yield* notes.update(jobs, { title: "All jobs" });
      yield* notes.setSchema(jobs, as("customer", { back: null }));
      yield* notes.setLink(job, "customer", ravi, true);
      expect((yield* notes.history(ravi))[0]!.column!.name).toBe("All jobs");
    }),
  ));

test("a change of type records only what was lost, and it cannot be restored", () =>
  withNotebook((notes) =>
    Effect.gen(function* () {
      const { job, jobs, as } = yield* shop(notes);
      yield* notes.setCell(job, "multi", ["b", "a"]);
      yield* notes.setCell(job, "text", "twelve");
      yield* notes.setCell(job, "check", false);
      const known = (yield* notes.history(job)).length;
      const next = as("multi", { type: "select" });
      yield* notes.setSchema(jobs, { ...next, columns: next.columns.map((column) => (column.id === "text" ? { ...column, type: "number" } : column.id === "check" ? { ...column, type: "text" } : column)) });
      const lost = (yield* notes.history(job)).slice(0, -known);
      expect(brief(lost).sort()).toEqual([["lost", "twelve", null, false], ["lost", ["b", "a"], ["b"], false]].sort());
      expect(lost.map((entry) => entry.column!.type).sort()).toEqual(["multi", "text"]); // The column as it was.
      expect(yield* refusal(notes.restoreChange(job, lost[0]!.id))).toContain("cannot be put back");
    }),
  ));

test("a number that reads differently from its text is a loss, commas and zeros at the end are not", () =>
  withNotebook((notes) =>
    Effect.gen(function* () {
      const { job, jobs, as, schema } = yield* shop(notes);
      /** The `lost` entry that a value leaves when its column becomes a Number. */
      const lose = (column: string, value: Cell, from: Partial<Column> = {}) =>
        Effect.gen(function* () {
          yield* notes.setSchema(jobs, as(column, from));
          yield* notes.setCell(job, column, value);
          const count = (yield* notes.history(job)).length;
          yield* notes.setSchema(jobs, as(column, { ...from, type: "number" }));
          const added = brief((yield* notes.history(job)).slice(0, -count));
          yield* notes.setSchema(jobs, schema);
          yield* notes.setCell(job, column, null);
          return added;
        });
      for (const [text, now] of [["00912345", "912345"], ["12345678901234567890", "12345678901234567000"], ["0x10", "16"], ["1e3", "1000"], ["0.12345678901234567890", "0.12345678901234568"]] as const)
        expect(yield* lose("text", text)).toEqual([["lost", text, now, false]]);
      for (const text of ["5", " 5.00 ", "1.50", "0.0", "100", "-7.10", "1,16,000.50"]) expect([text, yield* lose("text", text)]).toEqual([text, []]);
      expect(yield* lose("url", "007")).toEqual([["lost", "007", "7", false]]);
      const choices = [{ ...choice("a"), label: "007" }, { ...choice("b"), label: "7" }];
      expect(yield* lose("select", "a", { choices })).toEqual([["lost", "a", null, false]]);
      expect(yield* lose("select", "b", { choices })).toEqual([]);
      expect(yield* lose("multi", ["a"], { choices })).toEqual([["lost", ["a"], null, false]]);
    }),
  ));

test("a row that left its database records nothing more, and its links cannot be restored", () =>
  withNotebook((notes) =>
    Effect.gen(function* () {
      const { job, ravi, customers } = yield* shop(notes);
      yield* notes.setLink(job, "customer", ravi, true);
      yield* notes.trash(ravi);
      yield* notes.trash(customers);
      expect(yield* refusal(notes.restore(ravi))).toContain("restore its database Untitled first");
      yield* notes.remove(customers);
      const pages = yield* notes.restore(ravi); // Its database is gone forever, so it becomes a page at the top.
      expect(pageById(pages, ravi)).toMatchObject({ parent: null, props: expect.any(String) });
      const [link] = yield* notes.history(job);
      expect(link).toMatchObject({ kind: "link", now: "Ravi", restorable: false });
      expect(yield* refusal(notes.restoreChange(job, link!.id))).toContain("not in the database");

      const before = yield* notes.history(ravi);
      later();
      yield* notes.update(ravi, { title: "A page" });
      yield* notes.save(ravi, "Still a page", note("x"));
      yield* notes.setLink(job, "customer", ravi, false);
      expect((yield* notes.history(job))[0]).toMatchObject({ kind: "link", was: "Still a page", now: null });
      expect((yield* notes.history(ravi)).length).toBe(before.length);
    }),
  ));

test("a row with unreadable values offers no Restore of them, and a page without values gets no link entry", async () => {
  const folder = mkdtempSync(join(tmpdir(), "daftar-history-"));
  const opened = <A>(use: (notes: Notebook) => Effect.Effect<A, unknown>) => Effect.runPromise(Effect.scoped(Effect.flatMap(openNotebook(folder), use)));
  const edit = (id: string, props: string | null) => {
    const db = new Database(databaseIn(folder));
    db.run("UPDATE page SET props = ? WHERE id = ?", [props, id]);
    db.close();
  };
  const { job, ravi } = await opened((notes) =>
    Effect.tap(shop(notes), ({ job, ravi }) => Effect.andThen(notes.setLink(job, "customer", ravi, true), Effect.andThen(notes.setCell(job, "number", 1), notes.setCell(job, "number", 2)))),
  );
  edit(ravi, null);
  const count = await opened((notes) =>
    Effect.gen(function* () {
      const before = (yield* notes.history(ravi)).length;
      yield* notes.setLink(job, "customer", ravi, false);
      expect((yield* notes.history(job))[0]).toMatchObject({ kind: "link", was: "Ravi" });
      expect((yield* notes.history(ravi)).length).toBe(before);
      return (yield* notes.history(job)).length;
    }),
  );
  edit(job, '{"v":99,"values":{}}');
  await opened((notes) =>
    Effect.gen(function* () {
      const entries = yield* notes.history(job);
      expect(entries.length).toBe(count);
      const values = entries.filter((entry) => entry.kind === "value");
      expect(values.map((entry) => entry.restorable)).toEqual([false, false]);
      expect(yield* refusal(notes.restoreChange(job, values[0]!.id))).toContain("cannot be read");
    }),
  );
  rmSync(folder, { recursive: true });
});

test("deleting forever takes that row's entries only, and a failed change leaves none", () =>
  withNotebook((notes, folder) =>
    Effect.gen(function* () {
      const { job, ravi, asha } = yield* shop(notes);
      yield* notes.setLink(job, "customer", ravi, true);
      const others = [yield* notes.history(job), yield* notes.history(asha)].map((all) => all.length);
      yield* refusal(notes.setCell(job, "number", "many"));
      yield* refusal(notes.setLink(job, "customer", job, true));
      yield* notes.trash(ravi);
      expect((yield* notes.history(ravi)).length).toBe(2);
      yield* notes.remove(ravi);
      expect([yield* notes.history(job), yield* notes.history(asha)].map((all) => all.length)).toEqual(others);
      const db = new Database(databaseIn(folder), { readonly: true });
      expect((db.query("SELECT DISTINCT page FROM change").all() as Array<{ page: string }>).map((each) => each.page).sort()).toEqual([job, asha].sort());
      db.close();
    }),
  ));

test("very long runs of spaces and zeros take no time", () =>
  withNotebook((notes) =>
    Effect.gen(function* () {
      const { job, jobs, as } = yield* shop(notes);
      const title = `a${" ".repeat(200_000)}b`;
      const text = `0.${"0".repeat(200_000)}1`;
      const start = performance.now(); // Under 100 ms. With patterns that try every start it was many seconds.
      yield* notes.update(job, { title });
      yield* notes.setCell(job, "text", text);
      yield* notes.setSchema(jobs, as("text", { type: "number" }));
      const entries = yield* notes.history(job);
      expect(performance.now() - start).toBeLessThan(2000);
      expect(brief(entries).slice(0, 1)).toEqual([["lost", text, "0", false]]);
      expect(entries.find((entry) => entry.kind === "title")!.now).toBe(title);
    }),
  ));

test("a change of type over 2,000 rows records them all, fast", async () => {
  const folder = mkdtempSync(join(tmpdir(), "daftar-history-"));
  const opened = <A>(use: (notes: Notebook) => Effect.Effect<A, unknown>) => Effect.runPromise(Effect.scoped(Effect.flatMap(openNotebook(folder), use)));
  const jobs = uuid();
  await opened((notes) => notes.createDatabase(jobs, null));
  const schema: DatabaseSchema = { ...newSchema(), columns: [{ id: "n", name: "Name", type: "title" }, { id: "text", name: "Text", type: "text" }] };
  const db = new Database(databaseIn(folder));
  db.run("UPDATE page SET schema = ? WHERE id = ?", [writeSchema(schema), jobs]);
  db.transaction(() => {
    for (let i = 0; i < 2000; i++)
      db.run("INSERT INTO page (id, parent, position, title, icon, doc, text, created_at, updated_at, props) VALUES (?, ?, ?, 'x', 'doc', ?, '', 1, 1, ?)", [uuid(), jobs, i + 1, EMPTY_DOC, writeProps({ text: `word ${i}` })]);
  })();
  db.close();
  await opened((notes) =>
    Effect.gen(function* () {
      const start = performance.now();
      const pages = yield* notes.setSchema(jobs, { ...schema, columns: [schema.columns[0]!, { id: "text", name: "Text", type: "number" }] });
      expect(performance.now() - start).toBeLessThan(1000);
      expect(brief(yield* notes.history(rowsOf(pages, jobs).at(-1)!.id))).toEqual([["lost", "word 1999", null, false]]);
    }),
  );
  rmSync(folder, { recursive: true });
});
