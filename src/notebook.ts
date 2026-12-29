import { Database } from "bun:sqlite";
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { SqliteClient } from "@effect/sql-sqlite-bun";
import { Effect, Schema } from "effect";
import { Reactivity } from "effect/reactivity";
import { Cell, type Change, Column as DataColumn, type DatabaseSchema, EngineError, type Hit, type Page } from "./api.ts";
import { MAX_LENGTH, refsOf } from "./formula.ts";
import { columnsOf, databasesOf, otherSide, type Side } from "./links.ts";
import {
  addChoices, ancestorsOf, canReadProps, childrenOf, convert, COVERS, FOLDER_ICONS, fits, hasLoop, insideOf, isAlive, newSchema, PAGE_ICONS, type PageNode,
  pageById, readProps, readSchema, schemaOf, schemaProblem, valuesOf, withCell, withLink, wordsOf, writeProps, writeSchema,
} from "./pages.ts";
import { EMPTY_DOC, findIn, foldQuery, pageText, plainText, propsText } from "./text.ts";

/** The notebook format this app writes. Raise it together with a new step in `migrate`. */
const VERSION = 4;

export const explain = (error: unknown): string => {
  // SqlError hides the useful SQLite text a few causes down.
  let at = error as { message?: string; cause?: unknown; reason?: { cause?: unknown } };
  for (let next; (next = at?.reason?.cause ?? at?.cause); ) at = next as typeof at;
  return at?.message ?? String(error);
};
export const orEngineError = (what: string) =>
  Effect.mapError((error: unknown) => new EngineError({ message: `${what}: ${explain(error)}` }));
const refuse = (why: string) => Effect.fail(new Error(why));

export const databaseIn = (folder: string) => join(folder, "notes.db");

type Row = {
  id: string;
  parent: string | null;
  position: number;
  title: string;
  icon: string;
  cover: string | null;
  favorite: number;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
  props: string | null;
  schema: string | null;
  kind: Page["kind"];
};

const PAGE_TABLE = `CREATE TABLE page (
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

/** Format 1 to 2: database rows keep their values in `props`, databases their columns in `schema`. */
const TO_FORMAT_2 = ["ALTER TABLE page ADD COLUMN props TEXT", "ALTER TABLE page ADD COLUMN schema TEXT"];
/** Format 2 to 3: the history of database rows. It goes with its row when that is deleted forever. */
const TO_FORMAT_3 = [
  // AUTOINCREMENT, so the id of an entry that was merged away never comes back as another one.
  `CREATE TABLE change (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      page TEXT NOT NULL REFERENCES page(id) ON DELETE CASCADE,
      time INTEGER NOT NULL,
      kind TEXT NOT NULL,
      restored INTEGER NOT NULL DEFAULT 0,
      snapshot TEXT,
      was TEXT,
      now TEXT)`,
  "CREATE INDEX change_page ON change(page)",
];
/** Format 3 to 4: folders, which hold pages and have no text of their own. */
const TO_FORMAT_4 = ["ALTER TABLE page ADD COLUMN kind TEXT NOT NULL DEFAULT 'page'"];
/** The steps to each format, from format 1 on. */
const STEPS = [TO_FORMAT_2, TO_FORMAT_3, TO_FORMAT_4];

const PAGE_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

type Column = { name: string; type: string };
/** Everything in the file of a format, as `inspect` lists it. */
const objectsOf = (version: number) =>
  version >= 3 ? "index change_page,index sqlite_autoindex_page_1,table change,table page,table sqlite_sequence" : "index sqlite_autoindex_page_1,table page";
/** What to ask SQLite about the tables of a format: their columns, where they point, and what the index holds. */
const shapeQueries = (version: number) => [
  "PRAGMA table_xinfo(page)",
  "PRAGMA foreign_key_list(page)",
  ...(version >= 3 ? ["PRAGMA table_xinfo(change)", "PRAGMA foreign_key_list(change)", "PRAGMA index_list(change)", "PRAGMA index_xinfo(change_page)"] : []),
];
/** What SQLite answers for each format, format 1 first. */
const SHAPES: readonly string[] = (() => {
  const db = new Database(":memory:");
  const shape = (version: number) => JSON.stringify(shapeQueries(version).map((query) => db.query(query).all()));
  db.run(PAGE_TABLE);
  const shapes = [shape(1)];
  for (const steps of STEPS) {
    steps.forEach((step) => db.run(step));
    shapes.push(shape(shapes.length + 1));
  }
  db.close();
  return shapes;
})();

const selectPages = `SELECT id, parent, position, title, icon, cover, favorite, created_at, updated_at, deleted_at, props, schema, kind FROM page`;
const toPage = ({ favorite, created_at, updated_at, deleted_at, ...row }: Row): Page => ({
  ...row,
  favorite: favorite === 1,
  createdAt: created_at,
  updatedAt: updated_at,
  deletedAt: deleted_at,
});

/**
 * Refuses a file this app did not make, and changes nothing. Returns its format. The tables are looked at first:
 * a view, trigger or virtual table could run something as soon as `page` is touched.
 */
const inspect = (sql: SqliteClient.SqliteClient) =>
  Effect.gen(function* () {
    const foreign = refuse("its notes.db was not made by Daftar. Nothing was changed. Choose another folder.");
    const damaged = (what: string) => refuse(`its notes.db is damaged: ${what}. Nothing was changed. Put back a good copy, or choose another folder.`);

    const version = (yield* sql<{ user_version: number }>`PRAGMA user_version`)[0]!.user_version;
    if (version > VERSION)
      return yield* refuse("it was made by a newer version of Daftar. Update Daftar to open it. Nothing was changed.");
    if (version < 0) return yield* foreign;

    const schema = yield* sql<{ type: string; name: string; sql: string | null }>`SELECT type, name, sql FROM sqlite_schema`;
    const plain = schema.every((each) => each.type !== "table" || /^CREATE TABLE\b/i.test(each.sql ?? ""));
    const has = schema.map((each) => `${each.type} ${each.name}`).sort().join();

    if (version === 0) {
      if (has === "") return version;
      if (has !== "table note" || !plain) return yield* foreign;
      const columns = yield* sql<Column>`PRAGMA table_xinfo(note)`;
      if (columns.map(({ name, type }) => `${name} ${type}`).join() !== "id INTEGER,doc TEXT,updated_at INTEGER") return yield* foreign;
      const notes = yield* sql<{ fits: number }>`SELECT id = 1 AND typeof(doc) = 'text' AND typeof(updated_at) = 'integer' AS fits FROM note LIMIT 2`;
      if (notes.length > 1 || notes.some((note) => note.fits !== 1)) return yield* foreign;
      return version;
    }

    if (has !== objectsOf(version) || !plain) return yield* foreign;
    const shape = yield* Effect.forEach(shapeQueries(version), (query) => sql.unsafe(query));
    if (JSON.stringify(shape) !== SHAPES[version - 1]) return yield* foreign;
    // Only the kind of value: unreadable JSON in `props`, `schema` or the history never refuses the file.
    const misfits = yield* sql.unsafe(`SELECT 1 FROM page WHERE NOT (
      typeof(id) = 'text' AND typeof(parent) IN ('text', 'null') AND typeof(position) = 'integer' AND typeof(title) = 'text'
      AND typeof(icon) = 'text' AND typeof(cover) IN ('text', 'null') AND typeof(favorite) = 'integer' AND typeof(doc) = 'text'
      AND typeof(text) = 'text' AND typeof(created_at) = 'integer' AND typeof(updated_at) = 'integer'
      AND typeof(deleted_at) IN ('integer', 'null')
      ${version >= 2 ? "AND typeof(props) IN ('text', 'null') AND typeof(schema) IN ('text', 'null')" : ""}
      ${version >= 4 ? "AND typeof(kind) = 'text' AND kind IN ('page', 'folder')" : ""}) LIMIT 1`);
    if (misfits.length > 0) return yield* damaged("a page holds the wrong kind of value");
    if (version >= 3) {
      const wrong = yield* sql.unsafe(`SELECT 1 FROM change WHERE NOT (
        typeof(page) = 'text' AND typeof(time) = 'integer' AND typeof(kind) = 'text' AND typeof(restored) = 'integer'
        AND typeof(snapshot) IN ('text', 'null') AND typeof(was) IN ('text', 'null') AND typeof(now) IN ('text', 'null')) LIMIT 1`);
      if (wrong.length > 0) return yield* damaged("a row's history holds the wrong kind of value");
    }
    const pages = yield* sql<PageNode>`SELECT id, parent, position, created_at AS createdAt, deleted_at AS deletedAt FROM page`;
    if (pages.some((page) => !PAGE_ID.test(page.id))) return yield* damaged("a page id is not valid");
    if (hasLoop(pages)) return yield* damaged("a page is inside itself");
    if (version >= 4) {
      const folders = yield* sql`SELECT 1 FROM page WHERE kind = 'folder' AND (props IS NOT NULL OR schema IS NOT NULL OR cover IS NOT NULL
        OR parent IN (SELECT id FROM page WHERE kind = 'page')) LIMIT 1`;
      if (folders.length > 0) return yield* damaged("a folder has what only a page can have, or is inside a page");
    }
    return version;
  });

const connect = (filename: string, readonly: boolean) =>
  Effect.tap(SqliteClient.make({ filename, disableWAL: true, readonly }), (sql) => sql`PRAGMA trusted_schema = OFF`);

/** The text of a stored document, or none if the editor could not show it. That one is kept exactly as it is. */
const docText = (doc: string) => {
  try {
    return plainText(doc);
  } catch {
    return "";
  }
};

/**
 * Copies a notes.db of an older format, say 1, to notes.db.v1.bak beside it, or notes.db.v1.2.bak and so on:
 * an older copy is never overwritten. The copy must open as a good notebook of that format, or nothing goes on.
 * One with the same bytes, left by an upgrade that failed, is used again. Gives the new copy, or null when it is an old one.
 * Never inside a transaction: on Linux, closing a file that SQLite has open in the same app drops SQLite's locks on it.
 */
const backUp = (file: string, version: number) =>
  Effect.gen(function* () {
    const { copy, made } = yield* Effect.try({
      try: () => {
        for (let n = 1; ; n++) {
          const name = `${file}.v${version}${n === 1 ? "" : `.${n}`}.bak`;
          try {
            copyFileSync(file, name, constants.COPYFILE_EXCL);
            return { copy: name, made: true };
          } catch (error) {
            if ((error as { code?: string }).code !== "EEXIST") throw error;
          }
          const there = lstatSync(name);
          if (there.isFile() && there.size === statSync(file).size && readFileSync(name).equals(readFileSync(file))) return { copy: name, made: false };
        }
      },
      catch: (error) => new Error(`a backup of its notes.db could not be made (${explain(error)}). Nothing was changed.`),
    });
    // A short copy can still open as a good notebook, with pages missing at its end.
    const sameSize = statSync(copy, { throwIfNoEntry: false })?.size === statSync(file).size;
    const found = !sameSize ? -1 : yield* connect(copy, true).pipe(
      Effect.flatMap(inspect),
      Effect.scoped,
      Effect.catch(() => Effect.succeed(-1)),
    );
    if (found !== version) {
      if (made) rmSync(copy, { force: true }); // Ours, and not a good copy.
      return yield* refuse("the backup of its notes.db did not read back correctly. Nothing was changed.");
    }
    return made ? copy : null;
  });

/** Runs in one transaction: a crash or error part way leaves the file as it was. */
const migrate = (sql: SqliteClient.SqliteClient, version: number) =>
  Effect.gen(function* () {
    if (version === 0) {
      yield* sql.unsafe(PAGE_TABLE);
      // The proof app kept one note in this table. It becomes the first page.
      const old = (yield* sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'note'`).length > 0;
      const note = old ? (yield* sql<{ doc: string; updated_at: number }>`SELECT doc, updated_at FROM note WHERE id = 1`)[0] : undefined;
      const doc = note?.doc ?? EMPTY_DOC;
      const time = note?.updated_at ?? Date.now();
      yield* sql`INSERT INTO page (id, parent, position, title, icon, doc, text, created_at, updated_at)
        VALUES (${crypto.randomUUID()}, NULL, 0, '', 'doc', ${doc}, ${docText(doc)}, ${time}, ${time})`;
      if (old) yield* sql`DROP TABLE note`;
    }

    // The page table made above is format 1 too.
    for (const step of STEPS.slice(Math.max(version, 1) - 1).flat()) yield* sql.unsafe(step);
    yield* sql.unsafe(`PRAGMA user_version = ${VERSION}`);
  });

/** Opens a notebook folder, creating its contents if needed, unless `make` is false. Closing the scope closes the database. */
export const openNotebook = (folder: string, make = true) =>
  Effect.gen(function* () {
    const file = databaseIn(folder);
    const exists = yield* Effect.try({
      try: () => {
        const real = existsSync(folder) ? realpathSync.native(folder) : folder;
        if (/\.app(\/|$)/i.test(real))
          throw new Error("it is inside an app, so an app update would delete the notes. Choose another folder.");
        if (make) mkdirSync(folder, { recursive: true });
        // Also finds a link that leads nowhere, which SQLite would follow to make a file elsewhere.
        const found = lstatSync(file, { throwIfNoEntry: false });
        if (found && !found.isFile())
          throw new Error("its notes.db is a link or a folder, not a file. Nothing was changed. Choose the folder with the real notes.db.");
        if (!found && !make) throw new Error("its notes.db is not there.");
        return found !== undefined;
      },
      catch: (error) => error,
    });
    // First without the right to write, because even closing a file in WAL mode can change it.
    if (exists)
      yield* connect(file, true).pipe(
        Effect.flatMap(inspect),
        Effect.scoped,
        // SQLite's own errors are not a verdict: after a crash it must write to the file before it can be read.
        Effect.catchIf((error) => "_tag" in error, () => Effect.void),
      );
    // No WAL: there is one connection, and a WAL file would keep accepting writes after
    // the folder was moved or deleted, so saves would look fine and then be lost.
    const sql = yield* connect(file, false);
    // A copy written over the file keeps its identity. SQLite's own version number shows that, except when
    // both files went through equally many changes; the time and size of the file show it then too.
    const contents = Effect.map(sql<{ data_version: number }>`PRAGMA data_version`, (found) => found[0]!.data_version);
    const began = yield* contents; // Before looking, so that what another app does from here on is seen.
    const version = yield* inspect(sql);
    const [mode] = yield* sql<{ journal_mode: string }>`PRAGMA journal_mode = DELETE`;
    if (mode?.journal_mode !== "delete")
      return yield* refuse("another app has its notes.db open. Close that app, then choose the folder again.");
    yield* sql`PRAGMA synchronous = FULL`;
    yield* sql`PRAGMA foreign_keys = ON`;

    // Not taken before the journal mode above, which may write to the file itself.
    const stamp = () => {
      const stat = lstatSync(file, { throwIfNoEntry: false, bigint: true });
      return stat && `${stat.mtimeNs}:${stat.size}`;
    };

    if (version < VERSION) {
      const state = Effect.map(contents, (now) => `${now}:${stamp()}`);
      const before = `${began}:${stamp()}`;
      let copy: string | null = null;
      const untouched = Effect.gen(function* () {
        if ((yield* state) === before) return;
        if (copy) rmSync(copy, { force: true }); // It may be half of the old and half of the new.
        return yield* refuse("another app wrote to its notes.db just now. Nothing was changed. Close that app, then open the folder again.");
      });
      // A backup fails too when another Daftar has just upgraded the file: then that is what to say.
      if (version > 0) copy = yield* Effect.tapError(backUp(file, version), () => untouched);
      yield* sql.withTransaction(Effect.andThen(untouched, migrate(sql, version)));
    }

    const rows = sql.unsafe<Row>(selectPages);
    const list = Effect.map(rows, (found) => found.map(toPage));
    yield* list; // Fail here, not after the previous notebook has been closed.

    const identity = () => {
      const stat = lstatSync(file, { throwIfNoEntry: false });
      return stat && `${stat.dev}:${stat.ino}`;
    };
    const opened = identity();
    const inPlace = () => opened !== undefined && identity() === opened;
    const ours = yield* contents;
    let stamped = stamp();
    const overwritten = refuse(
      `${file} was overwritten by another app or a copy, so nothing was written to it. Copy your unsaved text, then choose “Open folder…” in the All projects list and pick this same folder to open what is there now.`,
    );
    /** Runs inside the write transaction, so no other SQLite app can get in between. */
    const stillOurs = Effect.gen(function* () {
      if ((yield* contents) !== ours) return yield* overwritten;
      if (stamp() === stamped) return;
      // Only the time may have changed, as on a network disk. Ask the disk again, past what SQLite remembers.
      const onDisk = yield* Effect.try({
        try: () => {
          const db = new Database(file, { readonly: true });
          try {
            return JSON.stringify(db.query(selectPages).all());
          } finally {
            db.close();
          }
        },
        catch: (error) => error,
      }).pipe(Effect.catch(() => Effect.succeed(null)));
      if (onDisk !== JSON.stringify(yield* rows)) return yield* overwritten;
    });

    /** Every change goes through here: all or nothing, and never into a file that is not ours. */
    const change = <A, E>(work: Effect.Effect<A, E>) =>
      Effect.gen(function* () {
        // SQLite refuses this too, but its message does not say what happened to the file.
        if (!inPlace())
          return yield* refuse(
            `${file} was moved or replaced. Put it back and press Retry, or copy your text and choose “Open folder…” in the All projects list.`,
          );
        let wrote = false;
        return yield* sql
          .withTransaction(Effect.andThen(stillOurs, Effect.suspend(() => ((wrote = true), work))))
          // Also when it failed: undoing a change touches the file as well.
          .pipe(Effect.ensuring(Effect.sync(() => void (wrote && (stamped = stamp())))));
      });

    const find = (id: string) =>
      Effect.gen(function* () {
        const pages = yield* list;
        const page = pages.find((each) => each.id === id);
        if (!page) return yield* refuse("this page no longer exists.");
        return { pages, page };
      });
    const findAlive = (id: string) =>
      Effect.tap(find(id), ({ pages, page }) => (isAlive(pages, page) ? Effect.void : refuse("this page is in the trash.")));
    /** A folder only holds pages: it has nothing to open or save, and no history. */
    const refuseFolder = (page: Page, what = "text of its own") => (page.kind === "folder" ? refuse(`this is a folder, which has no ${what}.`) : Effect.void);
    const lastPosition = (pages: readonly Page[], parent: string | null) =>
      Math.max(-1, ...pages.filter((page) => page.parent === parent).map((page) => page.position)) + 1;

    /** Adds an entry to a row's history, in the same transaction as the change itself. `column` is as that row's database sees it. */
    const record = (page: string, kind: Change["kind"], was: unknown, now: unknown, column: Side | null, restored: boolean) =>
      sql`INSERT INTO change (page, time, kind, restored, snapshot, was, now)
        VALUES (${page}, ${Date.now()}, ${kind}, ${restored ? 1 : 0}, ${toJson(column)}, ${toJson(was)}, ${toJson(now)})`;
    /** The entry that another edit of the title or the notes still belongs to. A restored one stands on its own. */
    const recent = (page: string, kind: "title" | "notes") =>
      Effect.map(sql<StoredChange>`SELECT * FROM change WHERE page = ${page} AND kind = ${kind} ORDER BY id DESC LIMIT 1`, ([last]) =>
        // Either way: after the clock was set back, a time far ahead must not swallow every edit until then.
        last && last.restored === 0 && Math.abs(Date.now() - last.time) < MERGE_FOR ? last : undefined,
      );
    const recordTitle = (page: Page, title: string, restored: boolean) =>
      Effect.gen(function* () {
        const was = oneLine(page.title);
        if (was === title) return;
        const last = restored ? undefined : yield* recent(page.id, "title");
        const entry = last && readChange(last);
        if (entry?.kind !== "title") yield* record(page.id, "title", was, title, null, restored);
        else if (entry.was === title) yield* sql`DELETE FROM change WHERE id = ${entry.id}`; // Back where it started.
        else yield* sql`UPDATE change SET now = ${toJson(title)} WHERE id = ${entry.id}`;
      });

    const open = (id: string) =>
      Effect.gen(function* () {
        yield* refuseFolder((yield* findAlive(id)).page);
        return (yield* sql<{ doc: string }>`SELECT doc FROM page WHERE id = ${id}`)[0]!.doc;
      });

    const save = (id: string, title: string, doc: string) =>
      Effect.gen(function* () {
        const words = yield* Effect.try({
          try: () => plainText(doc),
          catch: (error) => new Error(`the editor sent an invalid page, ${explain(error)}`),
        });
        return yield* change(
          Effect.gen(function* () {
            // In the trash is fine: the last words typed before deleting still count.
            const { pages, page } = yield* find(id);
            yield* refuseFolder(page);
            const text = pageText(words, valuesText(pages, page));
            const now = Date.now();
            if (isRow(pages, page)) {
              yield* recordTitle(page, oneLine(title), false);
              const stored = (yield* sql<{ doc: string }>`SELECT doc FROM page WHERE id = ${id}`)[0]!.doc;
              if (!sameDoc(stored, doc) && !(yield* recent(id, "notes"))) yield* record(id, "notes", null, null, null, false);
            }
            yield* sql`UPDATE page SET title = ${oneLine(title)}, doc = ${doc}, text = ${text}, updated_at = ${now} WHERE id = ${id}`;
            return now;
          }),
        );
      });

    const create = (id: string, parent: string | null) =>
      Effect.gen(function* () {
        if (!PAGE_ID.test(id)) return yield* refuse("the page id is not valid.");
        const pages = yield* list;
        if (pages.some((page) => page.id === id)) return yield* refuse("this page already exists.");
        const above = parent === null ? null : (yield* findAlive(parent)).page;
        if (above?.schema != null) yield* databaseOf(above); // Its row: only into a database that can be shown.
        const props = above?.schema != null ? writeProps({}) : null;
        const now = Date.now();
        yield* sql`INSERT INTO page (id, parent, position, title, icon, doc, text, created_at, updated_at, props)
          VALUES (${id}, ${parent}, ${lastPosition(pages, parent)}, '', 'doc', ${EMPTY_DOC}, '', ${now}, ${now}, ${props})`;
      });

    const createDatabase = (id: string, parent: string | null) =>
      Effect.gen(function* () {
        yield* create(id, parent);
        const above = parent === null ? null : (yield* find(parent)).page;
        if (above?.schema != null) return yield* refuse("a database cannot go inside a database.");
        if (above?.props != null) return yield* refuse("a database cannot go inside a row.");
        yield* sql`UPDATE page SET icon = 'table', schema = ${writeSchema(newSchema())} WHERE id = ${id}`;
        yield* create(crypto.randomUUID(), id);
      });

    const createFolder = (id: string, parent: string | null) =>
      Effect.gen(function* () {
        yield* checkFolderPlace(parent === null ? null : (yield* findAlive(parent)).page);
        yield* create(id, parent);
        yield* sql`UPDATE page SET icon = 'folder', kind = 'folder' WHERE id = ${id}`;
      });
    const checkFolderPlace = (parent: Page | null) =>
      parent === null || parent.kind === "folder" ? Effect.void : refuse("a folder only goes inside another folder.");

    const update = (
      id: string,
      next: { title?: string; icon?: string; cover?: string | null; favorite?: boolean },
      restored = false,
    ) =>
      Effect.gen(function* () {
        const { pages, page } = yield* findAlive(id);
        const { title, icon, cover, favorite } = { ...page, ...next };
        const folder = page.kind === "folder";
        if (!Object.hasOwn(folder ? FOLDER_ICONS : PAGE_ICONS, icon)) return yield* refuse("this icon does not exist.");
        if (folder && next.cover != null) return yield* refuse("a folder has no cover.");
        if (folder && next.favorite) return yield* refuse("a folder cannot be a favorite.");
        if (cover !== null && !Object.hasOwn(COVERS, cover)) return yield* refuse("this cover does not exist.");
        const edited = next.title !== undefined || next.icon !== undefined || next.cover !== undefined;
        if (isRow(pages, page)) yield* recordTitle(page, oneLine(title), restored);
        yield* sql`UPDATE page SET title = ${oneLine(title)}, icon = ${icon}, cover = ${cover}, favorite = ${favorite ? 1 : 0},
          updated_at = ${edited ? Date.now() : page.updatedAt} WHERE id = ${id}`;
      });

    const move = (id: string, parent: string | null, before: string | null) =>
      Effect.gen(function* () {
        const { pages, page } = yield* findAlive(id);
        if (page.props != null && pageById(pages, page.parent)?.schema != null) return yield* refuse("a row stays in its database.");
        if (parent !== null) {
          const target = (yield* findAlive(parent)).page;
          if (page.kind === "folder") yield* checkFolderPlace(target);
          if (target.schema != null) return yield* refuse("only rows go inside a database.");
          if (target.id === id || ancestorsOf(pages, target).some((each) => each.id === id))
            return yield* refuse(`a ${page.kind} cannot be moved inside itself.`);
        }
        const order = childrenOf(pages, parent).map((page) => page.id).filter((each) => each !== id);
        const at = before === null ? order.length : order.indexOf(before);
        if (at < 0) return yield* refuse("the page to put it in front of is not there.");
        order.splice(at, 0, id);
        yield* sql`UPDATE page SET parent = ${parent} WHERE id = ${id}`;
        for (const [position, each] of order.entries())
          yield* sql`UPDATE page SET position = ${position} WHERE id = ${each}`;
      });

    /** The schema of a database that can be shown. */
    const databaseOf = (page: Page) => {
      const schema = schemaIn(page);
      return typeof schema === "string" ? refuse(schema) : Effect.succeed(schema);
    };

    const setCell = (id: string, column: string, value: Cell, restored = false) =>
      Effect.gen(function* () {
        const { pages, page } = yield* findAlive(id);
        const database = pageById(pages, page.parent);
        if (page.props == null || !database) return yield* refuse("this page is not a row of a database.");
        const { columns } = yield* databaseOf(database);
        const at = columns.find((each) => each.id === column && each.type !== "title");
        if (!at) return yield* refuse("this column no longer exists.");
        // Also for null: emptying a link cell here would drop the links to rows in the trash with it.
        if (at.type === "formula") return yield* refuse(`${nameOf(at)} is a formula, so its cells are worked out and cannot be typed in.`);
        if (at.type === "relation") return yield* refuse(`${nameOf(at)} is a link column: its links are added and removed one at a time.`);
        if (value !== null && !fits(value, at)) return yield* refuse(`this value does not fit the column ${at.name}.`);
        // Writing would replace values that only look empty because this app cannot read them.
        if (!canReadProps(page.props)) return yield* refuse("this row's values cannot be read, so they were left as they are.");
        const [was, now] = [shownIn(readProps(page.props)[column], at), shownIn(value, at)];
        if (!looksSame(was, now)) yield* record(id, "value", was, now, snapshotOf(at, was, now), restored);
        const values = withCell(page.props, column, value);
        const { doc } = (yield* sql<{ doc: string }>`SELECT doc FROM page WHERE id = ${id}`)[0]!;
        yield* sql`UPDATE page SET props = ${writeProps(values)}, text = ${pageText(docText(doc), propsText(values, columns))},
          updated_at = ${Date.now()} WHERE id = ${id}`;
      });

    /**
     * Adds or removes one link, on the main side: `row` holds the list, `other` is the linked row.
     * Only that one id changes, so links to rows in the trash and ids this app does not know stay as they are.
     */
    const setLink = (row: string, column: string, other: string, on: boolean, restored = false) =>
      Effect.gen(function* () {
        const pages = yield* list;
        const plan = linkPlan(pages, row, column, other, on);
        if (typeof plan === "string") return yield* refuse(plan);
        const { page, database, at, done } = plan;
        if (done) return; // Already so: nothing is written, not even the time.
        const props = writeProps(withLink(page.props, column, other, on)!);
        // The search text stays: links are not part of it.
        yield* sql`UPDATE page SET props = ${props}, updated_at = ${Date.now()} WHERE id = ${row}`;

        /** The change as one of the two rows sees it. Each keeps its own entry, so deleting one row forever leaves the other's history whole. */
        const recordLink = (to: string, linked: Linked, side: Side) => record(to, "link", on ? null : linked, on ? linked : null, side, restored);
        const linked = pageById(pages, other);
        yield* recordLink(row, { id: other, title: linked?.title ?? "" }, snapshotOf(at));
        if (linked?.parent === at.target && linked?.props != null) yield* recordLink(other, { id: row, title: page.title }, otherSide(database, at));
      });

    /**
     * Writes a database's columns and tabs. A column whose type changed keeps only the values that fit
     * the new type, in every row, also those in the trash. Values of deleted columns stay in `props`,
     * so putting the column back (undo) brings them back. Every row's search text follows. What a change
     * of type takes away goes into the row's history, also when a Number no longer says what the text did (00912 to 912). A value
     * that says the same in its new form does not.
     */
    const setSchema = (id: string, next: DatabaseSchema) =>
      Effect.gen(function* () {
        const problem = schemaProblem(next);
        if (problem) return yield* refuse(problem);
        const { pages, page } = yield* findAlive(id);
        const before = yield* databaseOf(page);
        // One query for the whole database, 2,000 rows included. A row whose values cannot be read stays as it is, as in setCell.
        const all = yield* sql<{ id: string; doc: string; props: string }>`SELECT id, doc, props FROM page WHERE parent = ${id} AND props IS NOT NULL`;
        const rows = all.filter((row) => canReadProps(row.props));
        const values = rows.map((row) => readProps(row.props));
        // Everything that could lose data is refused here, before the first write.
        const unsafe = columnProblem(pages, page, before, next, values, all.length - rows.length);
        if (unsafe) return yield* refuse(unsafe);
        const retyped = new Map<string, { from: DatabaseSchema["columns"][number]; to: DatabaseSchema["columns"][number] }>();
        const columns = next.columns.map((to) => {
          const from = before.columns.find((each) => each.id === to.id);
          if (!from || from.type === to.type) return to;
          const column = addChoices(to, values.flatMap((each) => wordsOf(each[to.id], from)));
          retyped.set(to.id, { from, to: column });
          return column;
        });
        const schema = { ...next, columns };
        yield* sql`UPDATE page SET schema = ${writeSchema(schema)}, updated_at = ${Date.now()} WHERE id = ${id}`;
        for (const [index, row] of rows.entries()) {
          const own = values[index]!;
          for (const [column, { from, to }] of retyped) {
            const value = convert(own[column], from, to);
            const lost = lostIn(own[column], from, value, to);
            if (lost) yield* record(row.id, "lost", lost.was, lost.now, snapshotOf(from, lost.was, lost.now), false);
            if (value === undefined) delete own[column];
            else own[column] = value;
          }
          const props = writeProps(own);
          yield* sql`UPDATE page SET props = ${props}, text = ${pageText(docText(row.doc), propsText(own, columns))} WHERE id = ${row.id}`;
        }
      });

    const trash = (id: string) =>
      Effect.andThen(findAlive(id), sql`UPDATE page SET deleted_at = ${Date.now()} WHERE id = ${id}`);

    const restore = (id: string) =>
      Effect.gen(function* () {
        const { pages, page } = yield* find(id);
        if (page.deletedAt === null) return yield* refuse("this page is not in the trash.");
        const gone = ancestorsOf(pages, page).find((each) => each.deletedAt !== null);
        // At the top level it would be a page that can never go back. When its database is deleted forever, that is all it can be.
        if (gone && page.props != null && pageById(pages, page.parent)?.schema != null)
          return yield* refuse(gone.id === page.parent
            ? `restore its database ${gone.title || "Untitled"} first.`
            : `restore ${gone.title || "Untitled"} first: its database is in there.`);
        yield* sql`UPDATE page SET deleted_at = NULL WHERE id = ${id}`;
        if (gone) yield* sql`UPDATE page SET parent = NULL, position = ${lastPosition(pages, null)} WHERE id = ${id}`;
      });

    const remove = (id: string) =>
      Effect.gen(function* () {
        const { pages, page } = yield* find(id);
        if (page.deletedAt === null) return yield* refuse("only a page in the trash can be deleted forever.");
        // A subpage that was deleted on its own has its own line in the trash, so it stays there.
        const gone = [id, ...insideOf(pages, id).map((each) => each.id)];
        yield* sql`UPDATE page SET parent = NULL, position = ${lastPosition(pages, null)} WHERE deleted_at IS NOT NULL AND ${sql.in("parent", gone)}`;
        yield* sql`DELETE FROM page WHERE ${sql.in("id", gone)}`;
      });

    /** What puts an entry's old value back, through the same calls as any other edit, or why that cannot be done now. */
    const undoOf = (pages: readonly Page[], page: Page, entry: Entry) => {
      if (!isAlive(pages, page)) return "this page is in the trash.";
      if (!isRow(pages, page)) return "this page is not a row of a database.";
      switch (entry.kind) {
        case "notes":
          return "the history does not keep the text of notes.";
        case "lost":
          return "a value lost to a change of type cannot be put back.";
        case "title":
          return oneLine(entry.was) === oneLine(page.title) ? "the row already has this name." : update(page.id, { title: entry.was }, true);
        case "value": {
          const { column, was } = entry;
          const schema = schemaIn(pageById(pages, page.parent)!);
          if (typeof schema === "string") return schema;
          const at = schema.columns.find((each) => each.id === column.id);
          if (!at) return "this column no longer exists.";
          if (at.type !== column.type) return `the type of ${nameOf(at)} was changed since.`;
          if (was !== null && !fits(was, at)) return `this value no longer fits the column ${nameOf(at)}.`;
          if (!canRead(page)) return "this row's values cannot be read, so they were left as they are.";
          return looksSame(was, shownIn(valuesOf(page)[at.id], at)) ? "the row already has this value." : setCell(page.id, at.id, was, true);
        }
        case "link": {
          const { column, was, now } = entry;
          const linked = pageById(pages, (was ?? now)!.id);
          if (!linked) return "the linked row no longer exists.";
          // The links are always written on the main side, whichever row's history this is.
          const [row, other] = column.from === undefined ? [page, linked] : [linked, page];
          const plan = linkPlan(pages, row.id, column.id, other.id, was !== null);
          if (typeof plan === "string") return plan;
          if (other.parent !== plan.at.target) return `the linked row is not in the database that ${nameOf(plan.at)} links to.`;
          return plan.done ? "the link is already as it was." : setLink(row.id, column.id, other.id, was !== null, true);
        }
      }
    };

    // ponytail: reads and checks all of a row's entries each time. Fine for some thousands on one row; after that, read them in parts by id.
    const history = (id: string) =>
      Effect.gen(function* () {
        const { pages, page } = yield* find(id);
        yield* refuseFolder(page, "history");
        const stored = yield* sql<StoredChange>`SELECT * FROM change WHERE page = ${id} ORDER BY id DESC`;
        return stored.flatMap((each): Change[] => {
          const entry = readChange(each);
          if (!entry) return [];
          const { id, time, kind, restored } = entry;
          const [was, now] = entry.kind === "link" ? [entry.was?.title ?? null, entry.now?.title ?? null] : entry.kind === "notes" ? [null, null] : [entry.was, entry.now];
          const column = "column" in entry ? entry.column : null;
          return [{ id, time, kind, restored, column, was, now, restorable: typeof undoOf(pages, page, entry) !== "string" }];
        });
      });

    const restoreChange = (id: string, change: number) =>
      Effect.gen(function* () {
        const { pages, page } = yield* find(id);
        yield* refuseFolder(page, "history");
        const [stored] = yield* sql<StoredChange>`SELECT * FROM change WHERE id = ${change} AND page = ${id}`;
        const entry = stored && readChange(stored);
        if (!entry) return yield* refuse("this change is not in the row's history.");
        const undo = undoOf(pages, page, entry);
        if (typeof undo === "string") return yield* refuse(undo);
        yield* undo;
      });

    // ponytail: reads every page's text on each search. Fine for thousands of pages; after that,
    // FTS5 with its trigram tokenizer (unicode61 splits Hindi words at the vowel signs).
    const search = (query: string) =>
      Effect.gen(function* () {
        const wanted = foldQuery(query);
        const pages = yield* list;
        const texts = new Map(
          (yield* sql<{ id: string; text: string }>`SELECT id, text FROM page`).map((row) => [row.id, row.text]),
        );
        const hits: Array<Hit & { rank: number; updatedAt: number }> = [];
        for (const page of pages) {
          if (page.kind === "folder" || !isAlive(pages, page)) continue; // The pages inside a folder are found.
          const title = findIn(page.title, wanted);
          const text = findIn(texts.get(page.id) ?? "", wanted);
          const rank = title ? (title[0] === "" ? 0 : 1) : 2;
          if (title || text) hits.push({ id: page.id, title, text, rank, updatedAt: page.updatedAt });
        }
        return hits
          .sort((a, b) => a.rank - b.rank || b.updatedAt - a.updatedAt)
          .slice(0, 30)
          .map(({ id, title, text }): Hit => ({ id, title, text }));
      });

    /** Runs a change and returns the page list it left behind. */
    const thenList = <A, E>(work: Effect.Effect<A, E>) => change(Effect.andThen(work, list));
    return {
      folder,
      inPlace,
      /** Before opening the file again after a disk error: is it still the one this notebook wrote? */
      unchanged: Effect.suspend(() => (stamp() === stamped ? Effect.void : overwritten)),
      list,
      open,
      save,
      search,
      history,
      create: (id: string, parent: string | null) => thenList(create(id, parent)),
      createFolder: (id: string, parent: string | null) => thenList(createFolder(id, parent)),
      update: (id: string, next: Parameters<typeof update>[1]) => thenList(update(id, next)),
      move: (...args: Parameters<typeof move>) => thenList(move(...args)),
      createDatabase: (id: string, parent: string | null) => thenList(createDatabase(id, parent)),
      setSchema: (...args: Parameters<typeof setSchema>) => thenList(setSchema(...args)),
      setCell: (id: string, column: string, value: Cell) => thenList(setCell(id, column, value)),
      setLink: (row: string, column: string, other: string, on: boolean) => thenList(setLink(row, column, other, on)),
      restoreChange: (id: string, change: number) => thenList(restoreChange(id, change)),
      trash: (id: string) => thenList(trash(id)),
      restore: (id: string) => thenList(restore(id)),
      remove: (id: string) => thenList(remove(id)),
    };
  }).pipe(Effect.provide(Reactivity.layer), orEngineError(`Cannot open ${folder}`));

export type Notebook = Effect.Success<ReturnType<typeof openNotebook>>;

// ── The history of a row ─────────────────────────────────────────────────────
/** Edits of a title, and of the notes, this soon after the first one belong to the same entry. */
const MERGE_FOR = 10 * 60_000;

type StoredChange = { id: number; time: number; kind: string; restored: number; snapshot: string | null; was: string | null; now: string | null };
/** The other row of a link. The title is kept as it was then, so it can be read when that row is gone. */
const Linked = Schema.Struct({ id: Schema.String, title: Schema.String });
type Linked = typeof Linked.Type;
/** What an entry holds, by its kind. A link's column has `from` when the entry belongs to the row on the other side. */
const Entry = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("title"), was: Schema.String, now: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("notes") }),
  Schema.Struct({ kind: Schema.Literals(["value", "lost"]), column: DataColumn, was: Cell, now: Cell }),
  Schema.Struct({
    kind: Schema.Literal("link"),
    column: Schema.Struct({ ...DataColumn.fields, from: Schema.optionalKey(Schema.String) }),
    was: Schema.NullOr(Linked),
    now: Schema.NullOr(Linked),
  }),
]);
type Entry = typeof Entry.Type & { id: number; time: number; restored: boolean };
const decodeEntry = Schema.decodeUnknownSync(Entry);

const toJson = (value: unknown) => (value === null ? null : JSON.stringify(value));
/** An entry as it was written, or null for one this app cannot read: damaged, or of a kind it does not know. Never throws. */
const readChange = ({ id, time, kind, restored, ...json }: StoredChange): Entry | null => {
  const parse = (text: string | null): unknown => (text === null ? null : JSON.parse(text));
  if (Number.isNaN(new Date(time).getTime())) return null; // No date can hold it, so none can be shown.
  try {
    const entry = decodeEntry({ kind, column: parse(json.snapshot), was: parse(json.was), now: parse(json.now) });
    if (entry.kind === "link" && (entry.column.type !== "relation" || (entry.was === null) === (entry.now === null))) return null;
    if (entry.kind === "value" || entry.kind === "lost") {
      const { column, was, now } = entry;
      if (column.type === "title" || isWorkedOut(column) || [was, now].some((value) => value !== null && !fits(value, column))) return null;
    }
    return { ...entry, id, time, restored: restored !== 0 };
  } catch {
    return null;
  }
};

/** History is kept for the rows of databases only, also of a database that cannot be shown. */
const isRow = (pages: readonly Page[], page: Page) => page.props != null && pageById(pages, page.parent)?.schema != null;

/** A stored value as its cell shows it: null for an empty one, and for one that does not fit. */
const shownIn = (value: unknown, column: DataColumn): Cell =>
  fits(value, column) && value !== "" && !(Array.isArray(value) && value.length === 0) ? value : null;
/** An unticked checkbox looks the same as one never touched. */
const looksSame = (a: Cell, b: Cell) => JSON.stringify(a === false ? null : a) === JSON.stringify(b === false ? null : b);

/** A column for an entry: its name and type as they are now, and of its choices only those in `used`. */
const snapshotOf = <C extends DataColumn>({ choices, ...column }: C, ...used: Cell[]) => {
  const ids = used.flat();
  return column.type === "select" || column.type === "multi" ? { ...column, choices: (choices ?? []).filter((choice) => ids.includes(choice.id)) } : column;
};

/**
 * What a cell loses when its column goes from one type to another, or null. `value` is what is left of it.
 * `now` is what the old type can still show of that: the choice that Multi-select to Select keeps, or for a
 * Text the number it became, when that reads differently (00912, 0x10, more digits than a number holds).
 */
const lostIn = (old: unknown, from: DataColumn, value: Cell | undefined, to: DataColumn): { was: Cell; now: Cell } | null => {
  const was = shownIn(old, from);
  if (was === null || was === false) return null;
  if (value === undefined) return { was, now: null };
  if (to.type === "number") {
    // "1,180.50" is 1180.5: commas and zeros at the end of the decimals say nothing.
    let text = wordsOf(was, from).join().trim().replace(/,/g, "");
    if (/^[^.]*\.\d*$/.test(text)) {
      let end = text.length; // Counted back by hand: a pattern for the last zeros takes very long on a long text.
      while (text[end - 1] === "0") end--;
      text = text.slice(0, text[end - 1] === "." ? end - 1 : end);
    }
    return text === String(value) ? null : { was, now: from.type === "text" || from.type === "url" ? String(value) : null };
  }
  if (from.type !== "multi" || to.type !== "select") return null;
  const now = [value as string];
  const kept = wordsOf(now, from);
  return wordsOf(was, from).every((word) => kept.includes(word)) ? null : { was, now };
};

/** Whether two documents say the same. The editor may write the same one with its keys in another order. */
const sameDoc = (stored: string, doc: string) => {
  if (stored === doc) return true;
  try {
    return Bun.deepEquals(JSON.parse(stored), JSON.parse(doc));
  } catch {
    return false; // The stored one cannot be read, so this is a change.
  }
};

/** The columns and tabs of a database that can be shown, or why there are none. */
const schemaIn = (page: Page): DatabaseSchema | string => {
  const schema = schemaOf(page);
  return schema === null ? "this page is not a database." : schema === "unreadable" ? "this database cannot be shown." : schema;
};

const readable = new WeakMap<Page, boolean>();
/** `canReadProps` of a row, asked once: a row's history asks it for every entry. */
const canRead = (page: Page) => {
  let found = readable.get(page);
  if (found === undefined) readable.set(page, (found = page.props != null && canReadProps(page.props)));
  return found;
};

/** Where one link would be added or removed, and whether that is `done` already. Or why it cannot be. */
const linkPlan = (pages: readonly Page[], row: string, column: string, other: string, on: boolean) => {
  const page = pageById(pages, row);
  if (!page) return "this page no longer exists.";
  // Removing also works on a row in the trash, as the other side still lists that link with Remove.
  if (on && !isAlive(pages, page)) return "this page is in the trash.";
  const database = pageById(pages, page.parent);
  if (page.props == null || !database) return "this page is not a row of a database.";
  if (!isAlive(pages, database)) return "this database is in the trash.";
  const schema = schemaIn(database);
  if (typeof schema === "string") return schema;
  const at = schema.columns.find((each) => each.id === column && each.type === "relation");
  if (!at) return "this link column no longer exists.";
  if (on) {
    // Taking a link away asks nothing of the other row: it may be in the trash, gone, or no longer a row.
    const linked = pageById(pages, other);
    if (!linked) return "the row to link no longer exists.";
    if (!isAlive(pages, linked)) return "the row to link is in the trash.";
    if (linked.parent !== at.target || linked.props == null) return `this row is not in the database that ${nameOf(at)} links to.`;
    const target = schemaIn(pageById(pages, at.target)!); // Not into one that this app cannot read, which shows no links.
    if (typeof target === "string") return target;
  }
  if (!canRead(page)) return "this row's values cannot be read, so they were left as they are."; // As in setCell.
  const links = valuesOf(page)[column] ?? [];
  if (!isIdList(links)) return `the links of ${nameOf(at)} in this row cannot be read, so they were left as they are.`;
  return { page, database, at, done: links.includes(other) === on };
};

/** A row's values as search text, read with its database's columns. "" for any other page. */
const valuesText = (pages: readonly Page[], page: Page) => {
  const schema = page.props == null ? null : readSchema(pageById(pages, page.parent)?.schema);
  return schema === null || schema === "unreadable" ? "" : propsText(readProps(page.props), schema.columns);
};

const nameOf = (column: DataColumn) => column.name || "Untitled";
const isIdList = (value: unknown): value is string[] => Array.isArray(value) && value.every((each) => typeof each === "string");
const isWorkedOut = (column: DataColumn) => column.type === "relation" || column.type === "formula";
const kindOf = (column: DataColumn) => (column.type === "relation" ? "link" : "formula");

/**
 * Whether a column of this kind could have stored this value. By its shape only, not `fits`: a deleted
 * Select may hold a choice that is gone by now, and its Undo must still work. Lists get one more look,
 * as choice ids and row ids are both lists of text.
 */
const couldHold = (pages: readonly Page[], column: DataColumn, value: unknown) => {
  switch (column.type) {
    case "text":
    case "url":
    case "date":
    case "select":
      return typeof value === "string";
    case "number":
      return typeof value === "number";
    case "checkbox":
      return typeof value === "boolean";
    case "multi":
      return isIdList(value) && !value.some((id) => pageById(pages, id)); // Not a list of links.
    case "relation":
      // Not links into another database. A row that a restore moved to the top level is fine, as is one that is gone.
      return isIdList(value) && !value.some((id) => {
        const home = pageById(pages, pageById(pages, id)?.parent ?? null);
        return home?.schema != null && home.id !== column.target;
      });
    case "title":
    case "formula":
      return false; // Neither stores anything.
  }
};

/**
 * Why `next` must not replace a database's columns, or null. Type changes have no undo, so the ones
 * that would lose links, or blank amounts in a formula somewhere, are refused. `values` are every row's
 * stored values, rows in the trash included. `unreadable` counts the rows whose values cannot be read.
 */
const columnProblem = (pages: readonly Page[], database: Page, before: DatabaseSchema, next: DatabaseSchema, values: readonly Record<string, unknown>[], unreadable: number) => {
  const retyped: DataColumn[] = [];
  for (const to of next.columns) {
    const from = before.columns.find((each) => each.id === to.id);
    // Only a formula whose text is new or changed, so an old long one never blocks other edits.
    if (to.type === "formula" && (to.formula ?? "").length > MAX_LENGTH && to.formula !== from?.formula)
      return `the formula of ${nameOf(to)} is longer than 2,000 characters.`;
    if (from?.type === "relation" && to.type === "relation" && from.target !== to.target)
      return `${nameOf(to)} cannot link to another database. Delete it and add a new link column.`;
    if (from?.type === to.type) continue;

    // Any stored value counts, also one that does not fit and so does not show.
    const stored = values.filter((each) => Object.hasOwn(each, to.id)).map((each) => each[to.id]);
    if (from) {
      if (isWorkedOut(from)) return `${nameOf(to)} is a ${kindOf(from)} column, which keeps its type. Delete it and add a new column.`;
      // Such a row may hold a value of the old type, which would stay behind under the new one.
      if (unreadable > 0)
        return `${unreadable} ${unreadable === 1 ? "row" : "rows"} of this database cannot be read (rows in the trash count too), so ${nameOf(to)} keeps its type.`;
      retyped.push(from);
      if (isWorkedOut(to) && stored.length > 0)
        return `${nameOf(to)} has values in ${stored.length} ${stored.length === 1 ? "row" : "rows"} (rows in the trash count too), so it cannot become a ${kindOf(to)} column. Add a new column.`;
    } else {
      // New, or a deleted column that Undo puts back and that finds its values again. Deleting a column and
      // adding another kind under its id must not be a way around the refusals above, so what is stored
      // has to be something a column of this kind could have written.
      const wrong = stored.filter((value) => !couldHold(pages, to, value)).length;
      if (wrong > 0) return `${nameOf(to)} has values of another kind in ${wrong} ${wrong === 1 ? "row" : "rows"} (rows in the trash count too). Add a new column.`;
    }
    if (to.type !== "relation") continue;
    if (to.target === database.id) return "a link column links to another database, not to its own.";
    // A database that is gone is fine: that is Undo of a deleted link column, which then says so in its cells.
    const target = pageById(pages, to.target ?? null);
    if (target && target.schema == null) return "a link column links to a database, and this page is not one.";
  }
  if (retyped.length === 0) return null;
  // Formulas are read with the columns as they will be, so one deleted in the same save does not count.
  const after = pages.map((page) => (page.id === database.id ? { ...page, schema: writeSchema(next) } : page));
  // Matched on the bare column id, in every database, trash included. A formula whose link column is deleted
  // right now still names the column, and Undo of that delete must not find the type changed under it.
  for (const base of databasesOf(after))
    for (const user of columnsOf(after, base)) {
      if (user.type !== "formula" || user.from !== undefined) continue;
      const ids = refsOf(user.formula ?? "").flatMap((ref) => [ref.link, ref.column]);
      const column = retyped.find((each) => ids.includes(each.id));
      if (column)
        return `${nameOf(column)} is used by the formula ${nameOf(user)} in ${pageById(after, base)?.title || "Untitled"}, so its type cannot be changed. Change the formula first.`;
    }
  return null;
};

/** Every run of white space with a line break in it becomes one space. In two steps, as one pattern for it takes very long on a long run. */
const oneLine = (title: string) => title.replace(/\s+/g, (run) => (/[\r\n]/.test(run) ? " " : run)).trim();
