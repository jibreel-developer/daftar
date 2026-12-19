import { Database } from "bun:sqlite";
import { existsSync, lstatSync, mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { SqliteClient } from "@effect/sql-sqlite-bun";
import { Effect } from "effect";
import { Reactivity } from "effect/reactivity";
import { EngineError, type Hit, type Page } from "./api.ts";
import { ancestorsOf, childrenOf, COVERS, hasLoop, insideOf, isAlive, PAGE_ICONS } from "./pages.ts";
import { EMPTY_DOC, findIn, foldQuery, plainText } from "./text.ts";

/** The notebook format this app writes. Raise it together with a new step in `migrate`. */
const VERSION = 1;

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

const PAGE_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

type Column = { name: string; type: string };
/** What SQLite says about the `page` table this app makes: its columns and where `parent` points. */
const PAGE_SHAPE = (() => {
  const db = new Database(":memory:");
  db.run(PAGE_TABLE);
  const shape = [db.query("PRAGMA table_xinfo(page)").all(), db.query("PRAGMA foreign_key_list(page)").all()];
  db.close();
  return JSON.stringify(shape);
})();

const selectPages = `SELECT id, parent, position, title, icon, cover, favorite, created_at, updated_at, deleted_at FROM page`;
const toPage = ({ favorite, created_at, updated_at, deleted_at, ...row }: Row): Page => ({
  ...row,
  favorite: favorite === 1,
  createdAt: created_at,
  updatedAt: updated_at,
  deletedAt: deleted_at,
});

/**
 * Refuses a file this app did not make, and changes nothing. The tables are looked at first:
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
      if (has === "") return;
      if (has !== "table note" || !plain) return yield* foreign;
      const columns = yield* sql<Column>`PRAGMA table_xinfo(note)`;
      if (columns.map(({ name, type }) => `${name} ${type}`).join() !== "id INTEGER,doc TEXT,updated_at INTEGER") return yield* foreign;
      const notes = yield* sql<{ fits: number }>`SELECT id = 1 AND typeof(doc) = 'text' AND typeof(updated_at) = 'integer' AS fits FROM note LIMIT 2`;
      if (notes.length > 1 || notes.some((note) => note.fits !== 1)) return yield* foreign;
      return;
    }

    if (has !== "index sqlite_autoindex_page_1,table page" || !plain) return yield* foreign;
    const shape = [yield* sql`PRAGMA table_xinfo(page)`, yield* sql`PRAGMA foreign_key_list(page)`];
    if (JSON.stringify(shape) !== PAGE_SHAPE) return yield* foreign;
    const misfits = yield* sql`SELECT 1 FROM page WHERE NOT (
      typeof(id) = 'text' AND typeof(parent) IN ('text', 'null') AND typeof(position) = 'integer' AND typeof(title) = 'text'
      AND typeof(icon) = 'text' AND typeof(cover) IN ('text', 'null') AND typeof(favorite) = 'integer' AND typeof(doc) = 'text'
      AND typeof(text) = 'text' AND typeof(created_at) = 'integer' AND typeof(updated_at) = 'integer'
      AND typeof(deleted_at) IN ('integer', 'null')) LIMIT 1`;
    if (misfits.length > 0) return yield* damaged("a page holds the wrong kind of value");
    const pages = (yield* sql.unsafe<Row>(selectPages)).map(toPage);
    if (pages.some((page) => !PAGE_ID.test(page.id))) return yield* damaged("a page id is not valid");
    if (hasLoop(pages)) return yield* damaged("a page is inside itself");
  });

const migrate = (sql: SqliteClient.SqliteClient) =>
  Effect.gen(function* () {
    const version = (yield* sql<{ user_version: number }>`PRAGMA user_version`)[0]!.user_version;
    if (version === VERSION) return;

    yield* sql.unsafe(PAGE_TABLE);

    // The proof app kept one note in this table. It becomes the first page.
    const old = (yield* sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'note'`).length > 0;
    const note = old ? (yield* sql<{ doc: string; updated_at: number }>`SELECT doc, updated_at FROM note WHERE id = 1`)[0] : undefined;
    const doc = note?.doc ?? EMPTY_DOC;
    let text = "";
    try {
      text = plainText(doc);
    } catch {
      // Kept exactly as it is. The editor reports that it cannot show it.
    }
    const time = note?.updated_at ?? Date.now();
    yield* sql`INSERT INTO page (id, parent, position, title, icon, doc, text, created_at, updated_at)
      VALUES (${crypto.randomUUID()}, NULL, 0, '', 'doc', ${doc}, ${text}, ${time}, ${time})`;
    if (old) yield* sql`DROP TABLE note`;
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
    const connect = (readonly: boolean) =>
      Effect.tap(SqliteClient.make({ filename: file, disableWAL: true, readonly }), (sql) => sql`PRAGMA trusted_schema = OFF`);
    // First without the right to write, because even closing a file in WAL mode can change it.
    if (exists)
      yield* connect(true).pipe(
        Effect.flatMap(inspect),
        Effect.scoped,
        // SQLite's own errors are not a verdict: after a crash it must write to the file before it can be read.
        Effect.catchIf((error) => "_tag" in error, () => Effect.void),
      );
    // No WAL: there is one connection, and a WAL file would keep accepting writes after
    // the folder was moved or deleted, so saves would look fine and then be lost.
    const sql = yield* connect(false);
    yield* inspect(sql);
    const [mode] = yield* sql<{ journal_mode: string }>`PRAGMA journal_mode = DELETE`;
    if (mode?.journal_mode !== "delete")
      return yield* refuse("another app has its notes.db open. Close that app, then choose the folder again.");
    yield* sql`PRAGMA synchronous = FULL`;
    yield* sql`PRAGMA foreign_keys = ON`;
    yield* sql.withTransaction(migrate(sql));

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
        const text = yield* Effect.try({
          try: () => plainText(doc),
          catch: (error) => new Error(`the editor sent an invalid page, ${explain(error)}`),
        });
        return yield* change(
          Effect.gen(function* () {
            yield* find(id); // In the trash is fine: the last words typed before deleting still count.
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
        if (parent !== null) yield* findAlive(parent);
        const now = Date.now();
        yield* sql`INSERT INTO page (id, parent, position, title, icon, doc, text, created_at, updated_at)
          VALUES (${id}, ${parent}, ${lastPosition(pages, parent)}, '', 'doc', ${EMPTY_DOC}, '', ${now}, ${now})`;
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
        const { pages } = yield* findAlive(id);
        if (parent !== null) {
          const target = (yield* findAlive(parent)).page;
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
      trash: (id: string) => thenList(trash(id)),
      restore: (id: string) => thenList(restore(id)),
      remove: (id: string) => thenList(remove(id)),
    };
  }).pipe(Effect.provide(Reactivity.layer), orEngineError(`Cannot open ${folder}`));

export type Notebook = Effect.Success<ReturnType<typeof openNotebook>>;

const oneLine = (title: string) => title.replace(/\s*[\r\n]+\s*/g, " ").trim();
