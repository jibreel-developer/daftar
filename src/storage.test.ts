import { expect, mock, test } from "bun:test";
import { Database } from "bun:sqlite";
import * as fs from "node:fs";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
/** A notebook exactly as format 2 wrote it. Never change this to make a test pass. */
const FORMAT_2 = `CREATE TABLE page (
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
      deleted_at INTEGER, props TEXT, schema TEXT)`;
const TABS = `"tabs":{"table":{"filter":{},"sort":null,"by":null},"board":{"filter":{},"sort":null,"by":null},"calendar":{"filter":{},"sort":null,"by":null}}`;
const JOBS_SCHEMA = `{"columns":[{"id":"n","name":"Name","type":"title"},{"id":"s","name":"स्थिति","type":"select","choices":[{"id":"c1","label":"बाकी","colour":"grey"}]},{"id":"q","name":"Qty","type":"number","format":"rupees"},{"id":"l","name":"ग्राहक","type":"relation","target":"00000000-0000-4000-8000-000000000002","back":"Jobs"}],${TABS},"v":1}`;
const CUSTOMERS_SCHEMA = `{"columns":[{"id":"n2","name":"Name","type":"title"}],${TABS},"v":1}`;
const at = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const [JOBS, CUSTOMERS, JOB, RAVI, GONE, PLAIN_PAGE] = [at(1), at(2), at(3), at(4), at(5), at(6)];
/** A folder with a format 2 notes.db: two databases, linked rows, one of them in the trash, Hindi text, and values nobody can read. */
const format2 = (more?: (db: Database) => void) => {
  const root = mkdtempSync(join(tmpdir(), "daftar-storage-"));
  const folder = join(root, "notebook");
  mkdirSync(folder);
  const file = join(folder, "notes.db");
  const db = new Database(file, { create: true });
  db.run(FORMAT_2);
  const rows = [
    [JOBS, null, 0, "काम", "table", "green", 1, doc, "पुराना पन्ना", 1700000000001, 1700000000002, null, null, JOBS_SCHEMA],
    [CUSTOMERS, null, 1, "ग्राहक", "table", null, 0, doc, "पुराना पन्ना", 1700000000003, 1700000000004, null, null, CUSTOMERS_SCHEMA],
    [JOB, JOBS, 0, "क्षत्रिय का काम", "doc", null, 0, doc, "पुराना पन्ना\nबाकी\n1180.1", 1700000000005, 1700000000006, null, `{"v":1,"values":{"s":"c1","q":1180.1,"l":["${RAVI}","${GONE}"]}}`, null],
    [RAVI, CUSTOMERS, 0, "रवि", "person", null, 0, doc, "पुराना पन्ना", 1700000000007, 1700000000008, null, `{"v":1,"values":{}}`, null],
    [GONE, CUSTOMERS, 1, "आशा", "doc", null, 0, doc, "पुराना पन्ना", 1700000000009, 1700000000010, 1700000000011, `{"v":1,"values":{}}`, null],
    [PLAIN_PAGE, JOB, 0, "inside", "sun", "plum", 0, doc, "x", 1700000000012, 1700000000013, null, "{bad", '{"v":9}'],
  ];
  for (const row of rows) db.run(`INSERT INTO page VALUES (${row.map(() => "?").join()})`, row as never);
  db.run("PRAGMA user_version = 2");
  more?.(db);
  db.close();
  return { root, folder, file };
};
const everyPage = (file: string) => {
  const db = new Database(file, { readonly: true });
  const pages = db.query("SELECT * FROM page ORDER BY id").all();
  db.close();
  return pages;
};
const historyOf = (file: string) => {
  const db = new Database(file, { readonly: true });
  const found = db.query("SELECT * FROM change ORDER BY id").all() as Array<Record<string, unknown>>;
  db.close();
  return found;
};

/** Format 1 turned into format 2 by hand, as the upgrade does. */
const toFormat2 = (db: Database) => {
  db.run("ALTER TABLE page ADD COLUMN props TEXT");
  db.run("ALTER TABLE page ADD COLUMN schema TEXT");
  db.run("PRAGMA user_version = 2");
};

const CHANGE_TABLE = `CREATE TABLE change (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      page TEXT NOT NULL REFERENCES page(id) ON DELETE CASCADE,
      time INTEGER NOT NULL,
      kind TEXT NOT NULL,
      restored INTEGER NOT NULL DEFAULT 0,
      snapshot TEXT,
      was TEXT,
      now TEXT)`;
const CHANGE_INDEX = "CREATE INDEX change_page ON change(page)";
/** Format 2 turned into format 3 by hand, as the upgrade does. */
const toFormat3 = (db: Database, table = CHANGE_TABLE, index = CHANGE_INDEX) => {
  db.run(table);
  db.run(index);
  db.run("PRAGMA user_version = 3");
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
  expect(after.version).toBe(3);
  expect(historyOf(file)).toEqual([]);
  expect(after.columns.slice(-2)).toEqual(["props", "schema"]);
  const backup = join(folder, "notes.db.v1.bak");
  expect(readFileSync(backup).equals(before)).toBe(true);
  expect(look(backup).version).toBe(1);

  await withOpen(folder, (notes) => notes.list); // Format 3 opens as it is: no second backup.
  expect(readdirSync(folder).sort()).toEqual(["notes.db", "notes.db.v1.bak"]);
  rmSync(root, { recursive: true });
});

test("an existing backup is never overwritten", async () => {
  const { root, folder, file } = format1();
  writeFileSync(join(folder, "notes.db.v1.bak"), "keep me");
  await withOpen(folder, (notes) => notes.list);
  expect(readFileSync(join(folder, "notes.db.v1.bak"), "utf8")).toBe("keep me");
  expect(look(join(folder, "notes.db.v1.2.bak")).version).toBe(1);
  expect(look(file).version).toBe(3);
  rmSync(root, { recursive: true });
});

test("a backup that does not read back as the same notebook stops the upgrade", async () => {
  const real = { ...fs };
  const long = writeProps({ t: "क्ष ".repeat(10_000) });
  /** Copies as usual, then damages the copy, as a bad disk would. */
  const spoilt = async (spoil: (copy: string) => void) => {
    const { root, folder, file } = format2((db) => db.run("UPDATE page SET props = ? WHERE id = ?", [long, JOB]));
    const before = readFileSync(file);
    let copies = 0;
    mock.module("node:fs", () => ({ ...real, copyFileSync: (...args: Parameters<typeof copyFileSync>) => (real.copyFileSync(...args), copies++, spoil(String(args[1]))) }));
    try {
      expect(await openError(folder)).toContain("did not read back correctly");
    } finally {
      mock.module("node:fs", () => real);
    }
    expect(copies).toBe(1);
    expect(readFileSync(file).equals(before)).toBe(true);
    expect(readdirSync(folder)).toEqual(["notes.db"]); // The bad copy is not left there looking like a backup.
    rmSync(root, { recursive: true });
  };
  await spoilt((copy) => {
    const bytes = readFileSync(copy);
    writeFileSync(copy, bytes.fill(0, 0, 4096)); // The right size, and not a notebook.
  });
  // The last bytes are missing, here of a row's long text. SQLite opens that and no check reads so far: only the size shows it.
  await spoilt((copy) => fs.truncateSync(copy, fs.statSync(copy).size - 100));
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
  expect(look(join(crashed, "notes.db"))).toEqual({ version: 3, columns: expect.arrayContaining(["props", "schema"]), titles: ["old", "old"] });
  expect(look(join(crashed, "notes.db.v1.bak"))).toMatchObject({ version: 1, titles: ["old", "old"] });
  rmSync(root, { recursive: true });
});

test("a format 2 notebook is backed up byte for byte, then upgraded with every page as it was and no history", async () => {
  const { root, folder, file } = format2();
  const [bytes, pages] = [readFileSync(file), everyPage(file)];
  await withOpen(folder, (notes) =>
    Effect.gen(function* () {
      expect((yield* notes.list).length).toBe(6);
      for (const id of [JOB, RAVI, GONE, PLAIN_PAGE]) expect(yield* notes.history(id)).toEqual([]);
    }),
  );
  expect(everyPage(file)).toEqual(pages);
  expect(look(file).version).toBe(3);
  expect(historyOf(file)).toEqual([]);
  expect(readFileSync(join(folder, "notes.db.v2.bak")).equals(bytes)).toBe(true);
  expect(readdirSync(folder).sort()).toEqual(["notes.db", "notes.db.v2.bak"]);

  // From here on changes are recorded, and opening it again is not another upgrade.
  await withOpen(folder, (notes) => notes.setLink(JOB, "l", GONE, false));
  await withOpen(folder, (notes) =>
    Effect.gen(function* () {
      expect(yield* notes.history(JOB)).toMatchObject([{ kind: "link", was: "आशा", now: null, column: { id: "l", name: "ग्राहक" } }]);
      expect(yield* notes.history(GONE)).toMatchObject([{ kind: "link", was: "क्षत्रिय का काम", now: null, column: { id: "l", name: "Jobs" } }]);
    }),
  );
  expect(readdirSync(folder).sort()).toEqual(["notes.db", "notes.db.v2.bak"]);
  rmSync(root, { recursive: true });
});

test("a crash part way through the upgrade leaves format 2, which then upgrades; an older backup stays", async () => {
  const { root, file } = format2();
  const [before, pages] = [readFileSync(file), everyPage(file)];
  const crashed = join(root, "crashed");
  mkdirSync(crashed);
  const db = new Database(file);
  db.run("PRAGMA cache_size = 1");
  db.run("PRAGMA cache_spill = 1");
  db.run("BEGIN");
  toFormat3(db);
  for (let i = 0; i < 200; i++) db.run("INSERT INTO change (page, time, kind, was) VALUES (?, 1, 'title', ?)", [JOB, "x".repeat(2000)]);
  for (const end of ["", "-journal"]) copyFileSync(file + end, join(crashed, `notes.db${end}`));
  db.run("ROLLBACK");
  db.close();
  expect(readFileSync(join(crashed, "notes.db")).equals(before)).toBe(false);

  writeFileSync(join(crashed, "notes.db.v2.bak"), "keep me");
  await withOpen(crashed, (notes) => notes.list);
  expect(look(join(crashed, "notes.db")).version).toBe(3);
  expect(everyPage(join(crashed, "notes.db"))).toEqual(pages);
  expect(historyOf(join(crashed, "notes.db"))).toEqual([]);
  expect(readFileSync(join(crashed, "notes.db.v2.bak"), "utf8")).toBe("keep me");
  expect(everyPage(join(crashed, "notes.db.v2.2.bak"))).toEqual(pages);
  expect(look(join(crashed, "notes.db.v2.2.bak")).version).toBe(2);
  rmSync(root, { recursive: true });
});

test("formats 2 and 3 open, and only the exact shape of each format is accepted", async () => {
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
  expect(readdirSync(ok.folder).sort()).toEqual(["notes.db", "notes.db.v2.bak"]);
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
  expect(await refused((db) => (toFormat2(db), db.run("PRAGMA user_version = 3")))).toContain(foreign);
  expect(await refused((db) => (toFormat2(db), toFormat3(db), db.run("PRAGMA user_version = 4")))).toContain("newer version");
  expect(await refused((db) => (toFormat2(db), toFormat3(db), db.run("PRAGMA user_version = 2")))).toContain(foreign);
  for (const [table, index] of [
    [CHANGE_TABLE.replace(" AUTOINCREMENT", ""), CHANGE_INDEX],
    [CHANGE_TABLE.replace(" ON DELETE CASCADE", ""), CHANGE_INDEX],
    [CHANGE_TABLE.replace("was TEXT", "was BLOB"), CHANGE_INDEX],
    [CHANGE_TABLE, "CREATE INDEX change_page ON change(time)"],
    [CHANGE_TABLE, "CREATE UNIQUE INDEX change_page ON change(page)"],
    [CHANGE_TABLE, "CREATE INDEX change_page ON change(page) WHERE time > 0"],
    [CHANGE_TABLE, "CREATE INDEX other ON change(page)"],
    [CHANGE_TABLE, "CREATE VIEW v AS SELECT 1"],
  ] as const)
    expect(await refused((db) => (toFormat2(db), toFormat3(db, table, index)))).toContain(foreign);
  for (const wrong of ["time = 'then'", "kind = x'00'", "restored = 'no'", "snapshot = x'00'", "was = x'00'", "now = x'00'"])
    expect(await refused((db) => (toFormat2(db), toFormat3(db), db.run("INSERT INTO change (page, time, kind) VALUES (?, 1, 'notes')", [A]), db.run(`UPDATE change SET ${wrong}`)))).toContain("wrong kind of value");
  expect(await refused((db) => (toFormat2(db), db.run("UPDATE page SET props = x'00'")))).toContain("wrong kind of value");
  expect(await refused((db) => (toFormat2(db), db.run("UPDATE page SET schema = x'00'")))).toContain("wrong kind of value");
});

test("history that cannot be read never refuses the file and is left out", async () => {
  const text = `{"id":"q","name":"Qty","type":"number"}`;
  const entries: Array<[kind: string, snapshot: string | null, was: string | null, now: string | null]> = [
    ["value", text, "1", "2"], // The one good entry.
    ["value", "{bad", "1", "2"],
    ["value", text, "1", "{bad"],
    ["value", text, '"one"', "2"],
    ["value", null, "1", "2"],
    ["title", null, null, '"b"'],
    ["link", text, '{"id":"x","title":"y"}', null],
    ["link", `{"id":"l","name":"L","type":"relation"}`, null, null],
    ["moved", null, '"a"', '"b"'],
  ];
  const { root, folder } = format2((db) => {
    toFormat3(db);
    for (const entry of entries) db.run("INSERT INTO change (page, time, kind, snapshot, was, now) VALUES (?, 1, ?, ?, ?, ?)", [JOB, ...entry]);
  });
  const late = new Database(join(folder, "notes.db"));
  late.run("INSERT INTO change (page, time, kind) VALUES (?, 8640000000000001, 'notes')", [JOB]); // One past the last moment a date can hold.
  late.close();
  await withOpen(folder, (notes) =>
    Effect.gen(function* () {
      expect(yield* notes.history(JOB)).toEqual([{ id: 1, time: 1, kind: "value", restored: false, column: { id: "q", name: "Qty", type: "number" }, was: 1, now: 2, restorable: true }]);
      expect((yield* Effect.flip(notes.restoreChange(JOB, 2))).message).toContain("not in the row's history");
    }),
  );
  expect(readdirSync(folder)).toEqual(["notes.db"]);
  rmSync(root, { recursive: true });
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

test("a proof app notebook goes straight to format 3 without a backup", async () => {
  const root = mkdtempSync(join(tmpdir(), "daftar-storage-"));
  const folder = join(root, "notebook");
  mkdirSync(folder);
  const db = new Database(join(folder, "notes.db"), { create: true });
  db.run("CREATE TABLE note (id INTEGER PRIMARY KEY, doc TEXT NOT NULL, updated_at INTEGER NOT NULL)");
  db.run("INSERT INTO note VALUES (1, ?, 1700000000000)", [doc]);
  db.close();
  await withOpen(folder, (notes) => Effect.map(notes.list, (pages) => expect(pages.length).toBe(1)));
  expect(look(join(folder, "notes.db")).version).toBe(3);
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
