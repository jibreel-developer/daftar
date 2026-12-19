/** The page tree, shared by the engine and the UI. Pages come as one flat list. */

export const PAGE_ICONS = {
  doc: "Page",
  sun: "Sun",
  book: "Book",
  list: "List",
  box: "Box",
  table: "Table",
  truck: "Truck",
  mark: "Bookmark",
  pencil: "Pencil",
  cal: "Calendar",
  person: "Person",
  home: "Home",
} as const;
export type PageIcon = keyof typeof PAGE_ICONS;

export const COVERS = {
  green: { label: "Bottle green", color: "#2f6150" },
  slate: { label: "Slate", color: "#62727e" },
  blue: { label: "Pale blue", color: "#a9c0d0" },
  sand: { label: "Sand", color: "#d3c8ae" },
  plum: { label: "Plum", color: "#6d586b" },
} as const;
export type Cover = keyof typeof COVERS;

export type PageNode = { id: string; parent: string | null; position: number; createdAt: number; deletedAt: number | null };

type Index = { byId: Map<string, PageNode>; alive: Map<string, boolean>; children: Map<string | null, PageNode[]> };

/** Worked out once per page list. A list is never changed in place: every change makes a new one. */
const indexes = new WeakMap<readonly PageNode[], Index>();
const indexOf = (pages: readonly PageNode[]): Index => {
  const known = indexes.get(pages);
  if (known) return known;
  const byId = new Map(pages.map((page) => [page.id, page]));
  const alive = new Map<string, boolean>();
  const children = new Map<string | null, PageNode[]>();
  for (const page of pages) {
    // Up to a page whose answer is known, then back down. Deep nesting must not overflow the stack.
    const path: PageNode[] = [];
    let at: PageNode | undefined = page;
    while (at && !alive.has(at.id)) {
      alive.set(at.id, at.deletedAt === null);
      path.push(at);
      at = at.parent === null ? undefined : byId.get(at.parent);
    }
    let above = at ? alive.get(at.id)! : true;
    for (const each of path.reverse()) alive.set(each.id, (above &&= each.deletedAt === null));

    if (page.deletedAt !== null) continue;
    const beside = children.get(page.parent);
    if (beside) beside.push(page);
    else children.set(page.parent, [page]);
  }
  for (const beside of children.values()) beside.sort((a, b) => a.position - b.position || a.createdAt - b.createdAt);
  const index = { byId, alive, children };
  indexes.set(pages, index);
  return index;
};

export const pageById = <P extends PageNode>(pages: readonly P[], id: string | null): P | undefined =>
  id === null ? undefined : (indexOf(pages).byId.get(id) as P | undefined);

/** From the direct parent up to the top-level page. */
export const ancestorsOf = <P extends PageNode>(pages: readonly P[], page: P): P[] => {
  const found = new Set<P>();
  for (let at = pageById(pages, page.parent); at && at.id !== page.id && !found.has(at); at = pageById(pages, at.parent)) found.add(at);
  return [...found];
};

/**
 * Only the page the user deleted carries a delete time; its subpages are in the trash because it is.
 * That way restoring it brings back exactly what went with it, not what was deleted before.
 */
export const isAlive = (pages: readonly PageNode[], page: PageNode) => indexOf(pages).alive.get(page.id) === true;

/** The subpages directly inside, in order, without the ones deleted on their own. */
export const childrenOf = <P extends PageNode>(pages: readonly P[], parent: string | null): readonly P[] =>
  (indexOf(pages).children.get(parent) ?? []) as P[];

/** All subpages at every depth that go along when `id` is deleted. Ones deleted on their own do not. */
export const insideOf = <P extends PageNode>(pages: readonly P[], id: string): P[] => {
  const found = new Set(childrenOf(pages, id));
  for (const page of found) for (const each of childrenOf(pages, page.id)) found.add(each); // Also visits what it adds.
  return [...found];
};

/** True when some page is inside itself, so that it can never be reached from the top. */
export const hasLoop = (pages: readonly PageNode[]): boolean => {
  const walkOf = new Map<string, PageNode>();
  for (const page of pages) {
    let at: PageNode | undefined = page;
    for (; at && !walkOf.has(at.id); at = pageById(pages, at.parent)) walkOf.set(at.id, page);
    if (at && walkOf.get(at.id) === page) return true;
  }
  return false;
};
