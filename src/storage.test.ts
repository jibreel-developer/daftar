import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { type Notebook, openNotebook } from "./notebook.ts";
import { newSchema, readProps, readSchema, writeProps, writeSchema } from "./pages.ts";

/** A notebook exactly as format 1 wrote it. Never change this to make a test pass. */
const FORMAT_1 = `CREATE TABLE page (
      id TEXT PRIMARY KEY,
      parent TEXT REFERENCES page(id),
      position INTEGER NOT NULL,
      title TEXT NOT NULL,
      icon TEXT NOT NULL,
      cover TEXT,
      favorite INTEGER NOT NULL DEFAULT 0,
      doc TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      deleted_at INTEGER)`;
const [A, B] = ["00000000-0000-4000-8000-00000000000a", "00000000-0000-4000-8000-00000000000b"];
const doc = JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "पुराना पन्ना" }] }] });

/** A folder with a format 1 notes.db holding pages A and B (inside A). `more` runs before closing. */
const format1 = (more?: (db: Database) => void) => {
  const root = mkdtempSync(join(tmpdir(), "daftar-storage-"));
  const folder = join(root, "notebook");
  mkdirSync(folder);
  const file = join(folder, "notes.db");
  const db = new Database(file, { create: true });
  db.run(FORMAT_1);
  for (const [id, parent] of [[A, null], [B, A]])
    db.run("INSERT INTO page VALUES (?, ?, 0, 'old', 'doc', NULL, 0, ?, 'पुराना पन्ना', 1700000000000, 1700000000000, NULL)", [id, parent, doc] as never);
  db.run("PRAGMA user_version = 1");
  more?.(db);
  db.close();
  return { root, folder, file };
};
/** Format 1 turned into format 2 by hand, as the upgrade does. */
const toFormat2 = (db: Database) => {
  db.run("ALTER TABLE page ADD COLUMN props TEXT");
  db.run("ALTER TABLE page ADD COLUMN schema TEXT");
  db.run("PRAGMA user_version = 2");
};

const withOpen = <A>(folder: string, use: (notes: Notebook) => Effect.Effect<A, unknown>) =>
  Effect.runPromise(Effect.scoped(Effect.flatMap(openNotebook(folder), use)));
const openError = (folder: string) =>
  Effect.runPromise(Effect.scoped(Effect.flip(openNotebook(folder)))).then((error) => error.message);

const look = (file: string) => {
  const db = new Database(file, { readonly: true });
  const version = (db.query("PRAGMA user_version").get() as { user_version: number }).user_version;
  const columns = (db.query("PRAGMA table_xinfo(page)").all() as Array<{ name: string }>).map((column) => column.name);
  const titles = (db.query("SELECT title FROM page ORDER BY id").all() as Array<{ title: string }>).map((row) => row.title);
  db.close();
  return { version, columns, titles };
};

test("a format 1 notebook is backed up, then upgraded, and keeps working", async () => {
  const { root, folder, file } = format1();
  const before = readFileSync(file);
  await withOpen(folder, (notes) =>
    Effect.gen(function* () {
      const pages = yield* notes.list;
      expect(pages.map((page) => [page.id, page.props, page.schema])).toEqual([[A, null, null], [B, null, null]]);
      yield* notes.save(B, "new", doc); // The upgrade itself is not mistaken for another app's copy.
    }),
  );
  const after = look(file);
  expect(after.version).toBe(2);
  expect(after.columns.slice(-2)).toEqual(["props", "schema"]);
  const backup = join(folder, "notes.db.v1.bak");
  expect(readFileSync(backup).equals(before)).toBe(true);
  expect(look(backup).version).toBe(1);

  await withOpen(folder, (notes) => notes.list); // Format 2 opens as it is: no second backup.
  expect(readdirSync(folder).sort()).toEqual(["notes.db", "notes.db.v1.bak"]);
  rmSync(root, { recursive: true });
});

test("an existing backup is never overwritten", async () => {
  const { root, folder, file } = format1();
  writeFileSync(join(folder, "notes.db.v1.bak"), "keep me");
  await withOpen(folder, (notes) => notes.list);
  expect(readFileSync(join(folder, "notes.db.v1.bak"), "utf8")).toBe("keep me");
  expect(look(join(folder, "notes.db.v1.2.bak")).version).toBe(1);
  expect(look(file).version).toBe(2);
  rmSync(root, { recursive: true });
});

// Windows has no read-only folders: chmod does nothing to them there.
test.skipIf(process.platform === "win32")("when no backup can be made, the notebook is not touched", async () => {
  const { root, folder, file } = format1();
  const before = readFileSync(file);
  chmodSync(folder, 0o555);
  try {
    expect(await openError(folder)).toContain("backup");
  } finally {
    chmodSync(folder, 0o755);
  }
  expect(readFileSync(file).equals(before)).toBe(true);
  expect(readdirSync(folder)).toEqual(["notes.db"]);
  rmSync(root, { recursive: true });
});

test("a crash part way through the upgrade leaves format 1, which then upgrades", async () => {
  const { root, file } = format1();
  const before = readFileSync(file);
  const crashed = join(root, "crashed");
  mkdirSync(crashed);
  const db = new Database(file);
  db.run("PRAGMA cache_size = 1");
  db.run("PRAGMA cache_spill = 1");
  db.run("BEGIN");
  toFormat2(db);
  // Enough to spill the changed pages into notes.db before the commit, as a big upgrade would.
  for (let i = 0; i < 200; i++)
    db.run("INSERT INTO page VALUES (?, NULL, 0, 'x', 'doc', NULL, 0, ?, '', 1, 1, NULL, NULL, NULL)", [crypto.randomUUID(), "x".repeat(2000)]);
  for (const end of ["", "-journal"]) copyFileSync(file + end, join(crashed, `notes.db${end}`)); // The power goes out here.
  db.run("ROLLBACK");
  db.close();
  expect(readFileSync(join(crashed, "notes.db")).equals(before)).toBe(false); // It really was part way.

  await withOpen(crashed, (notes) => Effect.map(notes.list, (pages) => expect(pages.map((page) => page.id)).toEqual([A, B])));
  expect(look(join(crashed, "notes.db"))).toEqual({ version: 2, columns: expect.arrayContaining(["props", "schema"]), titles: ["old", "old"] });
  expect(look(join(crashed, "notes.db.v1.bak"))).toMatchObject({ version: 1, titles: ["old", "old"] });
  rmSync(root, { recursive: true });
});

test("format 2 opens, and only the exact format 1 or 2 shape is accepted", async () => {
  const schema = newSchema();
  const ok = format1((db) => {
    toFormat2(db);
    db.run("UPDATE page SET props = ?, schema = ? WHERE id = ?", [writeProps({ c1: "Doing" }), writeSchema(schema), A]);
  });
  await withOpen(ok.folder, (notes) =>
    Effect.map(notes.list, (pages) => {
      expect(readProps(pages[0]!.props)).toEqual({ c1: "Doing" });
      expect(readSchema(pages[0]!.schema)).toEqual(schema);
    }),
  );
  expect(existsSync(join(ok.folder, "notes.db.v1.bak"))).toBe(false);
  rmSync(ok.root, { recursive: true });

  const refused = async (more: (db: Database) => void) => {
    const { root, folder, file } = format1(more);
    const before = readFileSync(file);
    const message = await openError(folder);
    expect(readFileSync(file).equals(before)).toBe(true);
    expect(readdirSync(folder)).toEqual(["notes.db"]);
    rmSync(root, { recursive: true });
    return message;
  };
  const foreign = "not made by Daftar";
  expect(await refused((db) => (toFormat2(db), db.run("ALTER TABLE page ADD COLUMN extra TEXT")))).toContain(foreign);
  expect(await refused((db) => (toFormat2(db), db.run("PRAGMA user_version = 1")))).toContain(foreign);
  expect(await refused((db) => db.run("PRAGMA user_version = 2"))).toContain(foreign);
  expect(await refused((db) => (db.run("ALTER TABLE page ADD COLUMN props INTEGER"), db.run("ALTER TABLE page ADD COLUMN schema TEXT"), db.run("PRAGMA user_version = 2")))).toContain(foreign);
  expect(await refused((db) => (toFormat2(db), db.run("PRAGMA user_version = 3")))).toContain("newer version");
  expect(await refused((db) => (toFormat2(db), db.run("UPDATE page SET props = x'00'")))).toContain("wrong kind of value");
  expect(await refused((db) => (toFormat2(db), db.run("UPDATE page SET schema = x'00'")))).toContain("wrong kind of value");
});

test("unreadable props or schema never refuse the file", async () => {
  const { root, folder } = format1((db) => {
    toFormat2(db);
    db.run("UPDATE page SET props = '{bad', schema = '[1]' WHERE id = ?", [A]);
    db.run(`UPDATE page SET props = '{"v":9,"values":{"c":1}}', schema = '{"v":9}' WHERE id = ?`, [B]);
  });
  await withOpen(folder, (notes) =>
    Effect.map(notes.list, (pages) => {
      for (const page of pages) {
        expect(readProps(page.props)).toEqual({});
        expect(readSchema(page.schema)).toBe("unreadable");
      }
    }),
  );
  expect(readProps(null)).toEqual({});
  expect(readProps('{"v":1,"values":[1]}')).toEqual({});
  expect(readSchema(null)).toBeNull();
  rmSync(root, { recursive: true });
});

test("a proof app notebook goes straight to format 2 without a backup", async () => {
  const root = mkdtempSync(join(tmpdir(), "daftar-storage-"));
  const folder = join(root, "notebook");
  mkdirSync(folder);
  const db = new Database(join(folder, "notes.db"), { create: true });
  db.run("CREATE TABLE note (id INTEGER PRIMARY KEY, doc TEXT NOT NULL, updated_at INTEGER NOT NULL)");
  db.run("INSERT INTO note VALUES (1, ?, 1700000000000)", [doc]);
  db.close();
  await withOpen(folder, (notes) => Effect.map(notes.list, (pages) => expect(pages.length).toBe(1)));
  expect(look(join(folder, "notes.db")).version).toBe(2);
  expect(readdirSync(folder)).toEqual(["notes.db"]);
  rmSync(root, { recursive: true });
});

test("row values go into the search text in the same write, and stay there after a save", async () => {
  const schema = newSchema();
  const status = schema.columns[1]!;
  const { root, folder } = format1((db) => {
    toFormat2(db);
    db.run("UPDATE page SET schema = ? WHERE id = ?", [writeSchema(schema), A]);
    db.run("UPDATE page SET props = ? WHERE id = ?", [writeProps({}), B]);
  });
  await withOpen(folder, (notes) =>
    Effect.gen(function* () {
      const pages = yield* notes.setCell(B, status.id, status.choices![1]!.id);
      expect(readProps(pages.find((page) => page.id === B)!.props)).toEqual({ [status.id]: status.choices![1]!.id });
      expect((yield* notes.search("doing")).map((hit) => hit.id)).toEqual([B]);
      yield* notes.save(B, "renamed", doc);
      expect((yield* notes.search("doing")).map((hit) => hit.id)).toEqual([B]);
      expect((yield* notes.search("पुराना")).length).toBe(2);
    }),
  );
  rmSync(root, { recursive: true });
});
