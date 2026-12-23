import { Database } from "bun:sqlite";
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, realpathSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { SqliteClient } from "@effect/sql-sqlite-bun";
import { Effect } from "effect";
import { Reactivity } from "effect/reactivity";
import { type Cell, type Column as DataColumn, type DatabaseSchema, EngineError, type Hit, type Page } from "./api.ts";
import { MAX_LENGTH, refsOf } from "./formula.ts";
import { columnsOf, databasesOf } from "./links.ts";
import {
  addChoices, ancestorsOf, canReadProps, childrenOf, convert, COVERS, fits, hasLoop, insideOf, isAlive, newSchema, PAGE_ICONS, type PageNode,
  pageById, readProps, readSchema, schemaProblem, withCell, withLink, wordsOf, writeProps, writeSchema,
} from "./pages.ts";
import { EMPTY_DOC, findIn, foldQuery, pageText, plainText, propsText } from "./text.ts";

/** The notebook format this app writes. Raise it together with a new step in `migrate`. */
const VERSION = 2;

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

const PAGE_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

type Column = { name: string; type: string };
/** What SQLite says about the `page` table of each format: its columns and where `parent` points. */
const PAGE_SHAPES: Record<number, string> = (() => {
  const db = new Database(":memory:");
  const shape = () => JSON.stringify([db.query("PRAGMA table_xinfo(page)").all(), db.query("PRAGMA foreign_key_list(page)").all()]);
  db.run(PAGE_TABLE);
  const one = shape();
  TO_FORMAT_2.forEach((step) => db.run(step));
  const two = shape();
  db.close();
  return { 1: one, 2: two };
})();

const selectPages = `SELECT id, parent, position, title, icon, cover, favorite, created_at, updated_at, deleted_at, props, schema FROM page`;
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

    if (has !== "index sqlite_autoindex_page_1,table page" || !plain) return yield* foreign;
    const shape = [yield* sql`PRAGMA table_xinfo(page)`, yield* sql`PRAGMA foreign_key_list(page)`];
    if (JSON.stringify(shape) !== PAGE_SHAPES[version]) return yield* foreign;
    // Only the kind of value: unreadable JSON in `props` or `schema` never refuses the file.
    const misfits = yield* sql.unsafe(`SELECT 1 FROM page WHERE NOT (
      typeof(id) = 'text' AND typeof(parent) IN ('text', 'null') AND typeof(position) = 'integer' AND typeof(title) = 'text'
      AND typeof(icon) = 'text' AND typeof(cover) IN ('text', 'null') AND typeof(favorite) = 'integer' AND typeof(doc) = 'text'
      AND typeof(text) = 'text' AND typeof(created_at) = 'integer' AND typeof(updated_at) = 'integer'
      AND typeof(deleted_at) IN ('integer', 'null')
      ${version >= 2 ? "AND typeof(props) IN ('text', 'null') AND typeof(schema) IN ('text', 'null')" : ""}) LIMIT 1`);
    if (misfits.length > 0) return yield* damaged("a page holds the wrong kind of value");
    const pages = yield* sql<PageNode>`SELECT id, parent, position, created_at AS createdAt, deleted_at AS deletedAt FROM page`;
    if (pages.some((page) => !PAGE_ID.test(page.id))) return yield* damaged("a page id is not valid");
    if (hasLoop(pages)) return yield* damaged("a page is inside itself");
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
 * Copies a format 1 notes.db to notes.db.v1.bak beside it, or notes.db.v1.2.bak and so on: an older
 * copy is never overwritten. The copy must open as a good format 1 notebook, or nothing goes on.
 * Runs inside the upgrade transaction after its first read, so no other app can write in between.
 */
const backUp = (file: string) =>
  Effect.gen(function* () {
    const copy = yield* Effect.try({
      try: () => {
        for (let n = 1; ; n++) {
          const name = `${file}.v1${n === 1 ? "" : `.${n}`}.bak`;
          try {
            copyFileSync(file, name, constants.COPYFILE_EXCL);
            return name;
          } catch (error) {
            if ((error as { code?: string }).code !== "EEXIST") throw error;
          }
        }
      },
      catch: (error) => new Error(`a backup of its notes.db could not be made (${explain(error)}). Nothing was changed.`),
    });
    // A short copy can still open as a good notebook, with pages missing at its end.
    const sameSize = statSync(copy, { throwIfNoEntry: false })?.size === statSync(file).size;
    const version = !sameSize ? -1 : yield* connect(copy, true).pipe(
      Effect.flatMap(inspect),
      Effect.scoped,
      Effect.catch(() => Effect.succeed(-1)),
    );
    if (version !== 1) {
      rmSync(copy, { force: true }); // Ours, and not a good copy.
      return yield* refuse("the backup of its notes.db did not read back correctly. Nothing was changed.");
    }
  });

/** Runs in one transaction: a crash or error part way leaves the file as it was. */
const migrate = (sql: SqliteClient.SqliteClient, file: string) =>
  Effect.gen(function* () {
    const version = (yield* sql<{ user_version: number }>`PRAGMA user_version`)[0]!.user_version;
    if (version === VERSION) return;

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
    } else yield* backUp(file);

    for (const step of TO_FORMAT_2) yield* sql.unsafe(step);
    yield* sql.unsafe(`PRAGMA user_version = ${VERSION}`);
  });

/** Opens a notebook folder, creating its contents if needed. Closing the scope closes the database. */
export const openNotebook = (folder: string) =>
  Effect.gen(function* () {
    const file = databaseIn(folder);
    const exists = yield* Effect.try({
      try: () => {
        const real = existsSync(folder) ? realpathSync.native(folder) : folder;
        if (/\.app(\/|$)/i.test(real))
          throw new Error("it is inside an app, so an app update would delete the notes. Choose another folder.");
        mkdirSync(folder, { recursive: true });
        // Also finds a link that leads nowhere, which SQLite would follow to make a file elsewhere.
        const found = lstatSync(file, { throwIfNoEntry: false });
        if (found && !found.isFile())
          throw new Error("its notes.db is a link or a folder, not a file. Nothing was changed. Choose the folder with the real notes.db.");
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
    yield* inspect(sql);
    const [mode] = yield* sql<{ journal_mode: string }>`PRAGMA journal_mode = DELETE`;
    if (mode?.journal_mode !== "delete")
      return yield* refuse("another app has its notes.db open. Close that app, then choose the folder again.");
    yield* sql`PRAGMA synchronous = FULL`;
    yield* sql`PRAGMA foreign_keys = ON`;
    yield* sql.withTransaction(migrate(sql, file));

    const rows = sql.unsafe<Row>(selectPages);
    const list = Effect.map(rows, (found) => found.map(toPage));
    yield* list; // Fail here, not after the previous notebook has been closed.

    const identity = () => {
      const stat = lstatSync(file, { throwIfNoEntry: false });
      return stat && `${stat.dev}:${stat.ino}`;
    };
    const opened = identity();
    const inPlace = () => opened !== undefined && identity() === opened;

    // A copy written over the file keeps its identity. SQLite's own version number shows that, except when
    // both files went through equally many changes; the time and size of the file show it then too.
    const contents = Effect.map(sql<{ data_version: number }>`PRAGMA data_version`, (found) => found[0]!.data_version);
    const stamp = () => {
      const stat = lstatSync(file, { throwIfNoEntry: false, bigint: true });
      return stat && `${stat.mtimeNs}:${stat.size}`;
    };
    const ours = yield* contents;
    let stamped = stamp();
    const overwritten = refuse(
      `${file} was overwritten by another app or a copy, so nothing was written to it. Copy your unsaved text, then choose Change folder and this same folder to open what is there now.`,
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
            `${file} was moved or replaced. Put it back and press Retry, or copy your text and choose Change folder.`,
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
    const lastPosition = (pages: readonly Page[], parent: string | null) =>
      Math.max(-1, ...pages.filter((page) => page.parent === parent).map((page) => page.position)) + 1;

    const open = (id: string) =>
      Effect.gen(function* () {
        yield* findAlive(id);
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
            const text = pageText(words, valuesText(pages, page));
            const now = Date.now();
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

    const update = (
      id: string,
      next: { title?: string; icon?: string; cover?: string | null; favorite?: boolean },
    ) =>
      Effect.gen(function* () {
        const { page } = yield* findAlive(id);
        const { title, icon, cover, favorite } = { ...page, ...next };
        if (!Object.hasOwn(PAGE_ICONS, icon)) return yield* refuse("this icon does not exist.");
        if (cover !== null && !Object.hasOwn(COVERS, cover)) return yield* refuse("this cover does not exist.");
        const edited = next.title !== undefined || next.icon !== undefined || next.cover !== undefined;
        yield* sql`UPDATE page SET title = ${oneLine(title)}, icon = ${icon}, cover = ${cover}, favorite = ${favorite ? 1 : 0},
          updated_at = ${edited ? Date.now() : page.updatedAt} WHERE id = ${id}`;
      });

    const move = (id: string, parent: string | null, before: string | null) =>
      Effect.gen(function* () {
        const { pages, page } = yield* findAlive(id);
        if (page.props != null && pageById(pages, page.parent)?.schema != null) return yield* refuse("a row stays in its database.");
        if (parent !== null) {
          const target = (yield* findAlive(parent)).page;
          if (target.schema != null) return yield* refuse("only rows go inside a database.");
          if (target.id === id || ancestorsOf(pages, target).some((each) => each.id === id))
            return yield* refuse("a page cannot be moved inside itself.");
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
      const schema = readSchema(page.schema);
      return schema === null || schema === "unreadable"
        ? refuse(schema === null ? "this page is not a database." : "this database cannot be shown.")
        : Effect.succeed(schema);
    };

    const setCell = (id: string, column: string, value: Cell) =>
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
        const values = withCell(page.props, column, value);
        const { doc } = (yield* sql<{ doc: string }>`SELECT doc FROM page WHERE id = ${id}`)[0]!;
        yield* sql`UPDATE page SET props = ${writeProps(values)}, text = ${pageText(docText(doc), propsText(values, columns))},
          updated_at = ${Date.now()} WHERE id = ${id}`;
      });

    /**
     * Adds or removes one link, on the main side: `row` holds the list, `other` is the linked row.
     * Only that one id changes, so links to rows in the trash and ids this app does not know stay as they are.
     */
    const setLink = (row: string, column: string, other: string, on: boolean) =>
      Effect.gen(function* () {
        // Removing also works on a row in the trash, as the other side still lists that link with Remove.
        const { pages, page } = yield* (on ? findAlive(row) : find(row));
        const database = pageById(pages, page.parent);
        if (page.props == null || !database) return yield* refuse("this page is not a row of a database.");
        if (!isAlive(pages, database)) return yield* refuse("this database is in the trash.");
        const at = (yield* databaseOf(database)).columns.find((each) => each.id === column && each.type === "relation");
        if (!at) return yield* refuse("this link column no longer exists.");
        if (on) {
          // Taking a link away asks nothing of the other row: it may be in the trash, gone, or no longer a row.
          const linked = pages.find((each) => each.id === other);
          if (!linked) return yield* refuse("the row to link no longer exists.");
          if (!isAlive(pages, linked)) return yield* refuse("the row to link is in the trash.");
          if (linked.parent !== at.target || linked.props == null) return yield* refuse(`this row is not in the database that ${nameOf(at)} links to.`);
          yield* databaseOf(pageById(pages, at.target)!); // Not into one that this app cannot read, which shows no links.
        }
        if (!canReadProps(page.props)) return yield* refuse("this row's values cannot be read, so they were left as they are."); // As in setCell.
        const next = withLink(page.props, column, other, on);
        if (!next) return yield* refuse(`the links of ${nameOf(at)} in this row cannot be read, so they were left as they are.`);
        const props = writeProps(next);
        if (props === writeProps(readProps(page.props))) return; // Already so: nothing is written, not even the time.
        // The search text stays: links are not part of it.
        yield* sql`UPDATE page SET props = ${props}, updated_at = ${Date.now()} WHERE id = ${row}`;
      });

    /**
     * Writes a database's columns and tabs. A column whose type changed keeps only the values that fit
     * the new type, in every row, also those in the trash. Values of deleted columns stay in `props`,
     * so putting the column back (undo) brings them back. Every row's search text follows.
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
        const home = ancestorsOf(pages, page).every((each) => each.deletedAt === null);
        yield* sql`UPDATE page SET deleted_at = NULL WHERE id = ${id}`;
        if (!home) yield* sql`UPDATE page SET parent = NULL, position = ${lastPosition(pages, null)} WHERE id = ${id}`;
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
          if (!isAlive(pages, page)) continue;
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
      create: (id: string, parent: string | null) => thenList(create(id, parent)),
      update: (...args: Parameters<typeof update>) => thenList(update(...args)),
      move: (...args: Parameters<typeof move>) => thenList(move(...args)),
      createDatabase: (id: string, parent: string | null) => thenList(createDatabase(id, parent)),
      setSchema: (...args: Parameters<typeof setSchema>) => thenList(setSchema(...args)),
      setCell: (...args: Parameters<typeof setCell>) => thenList(setCell(...args)),
      setLink: (...args: Parameters<typeof setLink>) => thenList(setLink(...args)),
      trash: (id: string) => thenList(trash(id)),
      restore: (id: string) => thenList(restore(id)),
      remove: (id: string) => thenList(remove(id)),
    };
  }).pipe(Effect.provide(Reactivity.layer), orEngineError(`Cannot open ${folder}`));

export type Notebook = Effect.Success<ReturnType<typeof openNotebook>>;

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

const oneLine = (title: string) => title.replace(/\s*[\r\n]+\s*/g, " ").trim();
