/** Links between databases, read from the page list. Only the main column is stored; the other side is worked out here. */
import type { Column } from "./api.ts";
import { isAlive, pageById, type PageNode, rowsOf, schemaOf, valuesOf } from "./pages.ts";

/**
 * A column as its database has it. `from` is set on the other side of a link: the database whose column
 * holds the links. There `id` is the main column's id and `target` is that same database, so for both
 * sides `target` is where the linked rows live.
 */
export type Side = Column & { readonly from?: string; readonly hidden?: boolean };

type Titled = PageNode & { title?: string };

/** The other side of a link column of `database`, as the linked rows see it. A hidden one has no name of its own, so it goes by the database's title. */
export const otherSide = (database: Titled, column: Column): Side => ({
  id: column.id, name: column.back ?? (database.title || ""), type: "relation", target: database.id, back: column.name, from: database.id, hidden: column.back == null,
});

type Index = {
  columns: Map<string, readonly Side[]>;
  /** The same columns by id, filled when first asked. Ids come from files, so never a plain object. */
  byId: Map<string, Map<string, Side>>;
  /** Per database, the other sides it lost because their main database is in the trash. */
  trashed: Map<string, Set<string>>;
  /** Per other side, the rows of the main database that link to each row. Filled when first asked. */
  reverse: Map<string, Map<string, PageNode[]>>;
};

const indexes = new WeakMap<readonly PageNode[], Index>();
const indexOf = (pages: readonly Titled[]): Index => {
  const known = indexes.get(pages);
  if (known) return known;
  const columns = new Map<string, Side[]>();
  const others = new Map<string, Side[]>();
  const trashed = new Map<string, Set<string>>();
  // Oldest database first, so the other sides keep their order whatever order the list comes in.
  const databases = pages.filter((page) => page.schema != null).sort((a, b) => a.createdAt - b.createdAt);
  for (const page of databases) {
    const schema = schemaOf(page);
    if (schema === null || schema === "unreadable") continue;
    columns.set(page.id, [...schema.columns]);
    for (const column of schema.columns) {
      if (column.type !== "relation" || column.target === undefined) continue;
      if (!isAlive(pages, page)) {
        trashed.set(column.target, (trashed.get(column.target) ?? new Set()).add(column.id));
        continue;
      }
      // Also a hidden one: formulas may still use it.
      others.set(column.target, [...(others.get(column.target) ?? []), otherSide(page, column)]);
    }
  }
  for (const [database, sides] of others) {
    const own = columns.get(database);
    // Ids are random, so a clash means a damaged file. The database's own column wins, then the older link.
    for (const side of sides) if (own && !own.some((column) => column.id === side.id)) own.push(side);
  }
  const index = { columns, byId: new Map(), trashed, reverse: new Map() };
  indexes.set(pages, index);
  return index;
};

const NONE: readonly never[] = [];

/** A database's own columns, then the other sides of links that point at it. None when it cannot be read. */
export const columnsOf = (pages: readonly Titled[], database: string): readonly Side[] => indexOf(pages).columns.get(database) ?? NONE;

/** The ids of the databases that can be read, oldest first. */
export const databasesOf = (pages: readonly Titled[]): string[] => [...indexOf(pages).columns.keys()];

/** One column of a database by its id, own or other side. */
export const columnOf = (pages: readonly Titled[], database: string, id: string): Side | undefined => {
  const { byId } = indexOf(pages);
  let found = byId.get(database);
  if (!found) byId.set(database, (found = new Map(columnsOf(pages, database).map((column) => [column.id, column]))));
  return found.get(id);
};

/** True for a column id that was the other side of a link whose database is now in the trash. */
export const isTrashedSide = (pages: readonly Titled[], database: string, column: string) =>
  indexOf(pages).trashed.get(database)?.has(column) === true;

const linkersOf = (pages: readonly PageNode[], side: Side) => {
  const { reverse } = indexOf(pages);
  const key = `${side.from}\n${side.id}`;
  let found = reverse.get(key);
  if (!found) {
    found = new Map();
    // Rows of the main database that are in the trash are not in `rowsOf`, so they drop out here.
    for (const row of rowsOf(pages, side.from!)) {
      const ids = valuesOf(row)[side.id];
      if (!Array.isArray(ids)) continue;
      for (const id of new Set(ids)) {
        const list = found.get(id);
        if (list) list.push(row);
        else found.set(id, [row]);
      }
    }
    reverse.set(key, found);
  }
  return found;
};

/**
 * The rows a row is linked to through a column, from either side. An id stored twice counts once.
 * Ids of rows that are gone, or that are no longer rows of the linked database, are left out.
 * `trashed` are linked rows in the trash: only the main side has them, as its list is the stored one.
 */
export const linkedRows = <P extends PageNode>(pages: readonly P[], row: PageNode, side: Side): { alive: readonly P[]; trashed: readonly P[] } => {
  if (side.from !== undefined) return { alive: (linkersOf(pages, side).get(row.id) ?? NONE) as readonly P[], trashed: NONE };
  const ids = valuesOf(row)[side.id];
  // With the whole database in the trash, or unreadable, its links are hidden, not listed as trashed rows.
  if (targetProblem(pages, side.target) !== null || !Array.isArray(ids)) return { alive: NONE, trashed: NONE };
  const alive: P[] = [];
  const trashed: P[] = [];
  for (const id of new Set(ids)) {
    const page = typeof id === "string" ? pageById(pages, id) : undefined;
    if (!page || page.parent !== side.target || page.props == null) continue;
    (isAlive(pages, page) ? alive : trashed).push(page);
  }
  return { alive, trashed };
};

/** Why the links to a database cannot be followed, or null when they can. */
export const targetProblem = (pages: readonly PageNode[], target: string | null | undefined): string | null => {
  const page = pageById(pages, target ?? null);
  const schema = schemaOf(page);
  if (!page || schema === null) return "The linked database was deleted";
  if (!isAlive(pages, page)) return "The linked database is in the trash";
  return schema === "unreadable" ? "The linked database cannot be read" : null;
};

/**
 * The linked rows in the trash, from either side, for the list where a link can be taken away. Kept apart from
 * `linkedRows`, where a trashed row on the other side would turn a customer's total into an error.
 */
export const trashedLinks = <P extends PageNode>(pages: readonly P[], row: PageNode, side: Side): readonly P[] =>
  side.from === undefined
    ? linkedRows(pages, row, side).trashed
    : pages.filter((page) => {
        if (page.parent !== side.from || page.props == null || isAlive(pages, page)) return false;
        const ids = valuesOf(page)[side.id];
        return Array.isArray(ids) && ids.includes(row.id);
      });
