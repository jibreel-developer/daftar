import { useSyncExternalStore } from "react";
import type { Backdrop, Cell, Change as Entry, Column, Command, DatabaseSchema, Page, Project, Settings, Theme, Workspace } from "../api.ts";
import type { Side } from "../links.ts";
import { isGroundDark, PLAIN } from "../theme.ts";
import { ancestorsOf, childrenOf, isAlive, pageById, readSchema, withCell, withLink, writeProps } from "../pages.ts";
import { call, quitting, wait } from "./client.ts";
import { parseDoc } from "./editor/schema.ts";
import { cellOf, iso, schemaOf } from "./database/data.ts";
import { makeSaver, messageOf, type Saver, type SaveStatus } from "./saver.ts";

export type OpenPage = {
  id: string;
  /** As typed, ahead of what is saved. */
  title: string;
  /** Null when the editor cannot show this page. `problem` then says why, and nothing is saved. */
  doc: object | null;
  problem: string | null;
  /** Goes up each time a page is opened, so every opening gets a fresh editor and undo list. */
  opened: number;
};

type State = {
  ready: boolean;
  /** The open project's folder on disk. */
  folder: string | null;
  projects: readonly Project[];
  /** Where a new project goes unless another place is picked. */
  newProjectIn: string | null;
  pages: readonly Page[];
  settings: Settings;
  /** The open project's own colours. */
  theme: Theme;
  notice: string | null;
  open: OpenPage | null;
  status: SaveStatus;
  /** Of the titles of pages that are not open. */
  renaming: SaveStatus;
  /** No typing while a page is being left. "all" while the project changes or the app closes: then not in the sidebar either. */
  locked: boolean | "all";
  expanded: ReadonlySet<string>;
  /** The sidebar's sections that are folded away. For this session only, never saved. */
  folded: ReadonlySet<Section>;
  /** Opened in this session, latest first. */
  recent: readonly string[];
  /** `move` is the page or folder to move. */
  dialog: "search" | "trash" | "theme" | "projects" | "new-project" | { move: string } | null;
  /** The row of the sidebar whose name is being typed. */
  naming: string | null;
  /** On a narrow window the sidebar lies over the page, and starts hidden. */
  narrow: boolean;
  /** The Mac itself is set to dark. */
  systemDark: boolean;
  /** The desktop shows behind the window, where a theme is see-through. */
  glass: boolean;
  overlay: boolean;
  /** An open database row shows in a panel beside its database, not as a full page. Never on a narrow window. */
  panel: boolean;
  /** What an open row shows, for this session only. "history" only while a row is open, so nothing else has to ask. */
  rowView: "details" | "history";
  /** The history last read, of the row `id`. `problem`: why it could not be read the last time. Then `changes` are older, or null. */
  history: { id: string; changes: readonly Entry[] | null; problem: string | null } | null;
  /** While an entry of the history is being restored. */
  restoring: boolean;
  toast: { text: string; undo?: () => void; key: number } | null;
  /** The local day as YYYY-MM-DD, for today() in formulas. Looked at again when the window is. */
  today: string;
};

export type Section = "Favorites" | "Pages";
const without = (names: ReadonlySet<Section>, name: Section) => new Set([...names].filter((each) => each !== name));

const narrow = matchMedia("(max-width: 899px)");
const systemDark = matchMedia("(prefers-color-scheme: dark)");
let state: State = {
  ready: false,
  folder: null,
  projects: [],
  newProjectIn: null,
  pages: [],
  settings: { theme: "system", sidebarWidth: 260, sidebarOpen: true },
  theme: { look: PLAIN, accent: "graphite" },
  notice: null,
  open: null,
  status: "saved",
  renaming: "saved",
  locked: false,
  expanded: new Set(),
  folded: new Set(),
  recent: [],
  dialog: null,
  naming: null,
  narrow: narrow.matches,
  systemDark: systemDark.matches,
  glass: false,
  overlay: false,
  panel: false,
  rowView: "details",
  history: null,
  restoring: false,
  toast: null,
  today: iso(new Date()),
};

const listeners = new Set<() => void>();
export const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const getState = () => state;
export const set = (change: Partial<State>) => {
  state = { ...state, ...change };
  for (const listener of [...listeners]) listener();
};
export const useStore = <T>(select: (state: State) => T) => useSyncExternalStore(subscribe, () => select(state));

narrow.addEventListener("change", () => set({ narrow: narrow.matches, overlay: false }));
systemDark.addEventListener("change", () => set({ systemDark: systemDark.matches }));

export const titleOf = (page: { title: string }) => page.title || "Untitled";
/** Whether the app is dark now, and whether its sidebar is. */
export const isDark = ({ settings: { theme }, systemDark }: State) => (theme === "system" ? systemDark : theme === "dark");
export const isSidebarDark = (state: State) => isGroundDark(state.theme.look, isDark(state));
/** The open page's title, or "" when none is open. */
export const pageTitleOf = (state: State) => (state.folder && state.open ? titleOf(state.open) : "");
/** On the window itself, which the Mac shows in the Window menu and Mission Control. Main adds " — Daftar". */
export const sendWindowTitle = (title: string) =>
  call((client) => client.setTitle({ title })).catch(() => {}); // Only a label: nothing to tell the user.
export const livePage = (id: string | null): Page | null => {
  const page = pageById(state.pages, id);
  return page && isAlive(state.pages, page) ? page : null;
};
export const isFolder = (page: Page) => page.kind === "folder";
/** The first page from the top, at any depth. Folders have nothing to open. */
const firstPage = (parent: string | null = null): string | null => {
  const next = [...childrenOf(state.pages, parent)].reverse();
  for (let page; (page = next.pop()); ) {
    if (!isFolder(page)) return page.id;
    next.push(...[...childrenOf(state.pages, page.id)].reverse());
  }
  return null;
};
/** What to open where the user was sent to: the page itself, or the first one in the folder, or the first of all. */
const pageAt = (page: Page | null | undefined) => (page && (isFolder(page) ? firstPage(page.id) : page.id)) ?? firstPage();

/* ---------- the editor on screen ---------- */

/** What the open page offers to the rest of the app. */
export type EditorHandle = {
  read: () => object;
  /** Ends an unfinished IME composition without losing it, then stops editing. */
  lock: () => Promise<void>;
  unlock: () => void;
  focus: (where: "title" | "body") => void;
  undo: () => void;
  redo: () => void;
};
let editor: EditorHandle | null = null;
/** Reads the open page's text. Outlives the editor, so text is still saved when the page view breaks. */
let read: EditorHandle["read"] | null = null;
export const setEditor = (next: EditorHandle | null) => {
  editor = next;
  if (next) read = next.read;
  focusWanted();
};

/**
 * Where the open page should take the focus, once it is on screen and no sidebar lies over it.
 * The page behind the sidebar cannot take the focus, so asking at once would be lost.
 */
let wanted: "title" | "body" | null = null;
const focusWanted = () => {
  if (!wanted || (state.narrow && state.overlay)) return false;
  if (state.rowView === "history") {
    // The title and the text are hidden, so the switch above them stands in.
    const tab = document.getElementById("tab-history");
    if (!tab) return false;
    tab.focus();
  } else if (editor) editor.focus(wanted);
  else {
    // A database has no editor, only its title. A row open beside it has its own editor, which may still be on its way.
    const page = livePage(state.open?.id ?? null);
    const title = wanted === "title" && page && isDatabase(page) ? document.querySelector<HTMLElement>(".dbp h1 [role=textbox]") : null;
    if (!title) return false;
    title.focus();
  }
  wanted = null;
  return true;
};
const focusSoon = (where: "title" | "body") => {
  wanted = where;
  requestAnimationFrame(focusWanted);
};

/** Ends the rename that is being typed in the sidebar, keeping what was typed. */
let endRename: (() => void) | null = null;
export const setRenameEnd = (end: (() => void) | null) => void (endRename = end);

let saver: Saver | null = null;
export const retrySave = () => saver?.flush();
export const bodyEdited = () => saver?.edited();

/* ---------- doing things one after another ---------- */

let toasts = 0;
export const toast = (text: string, undo?: () => void) => set({ toast: { text, ...(undo && { undo }), key: ++toasts } });

/**
 * Anything that opens, leaves or changes pages waits for its turn, so two clicks cannot interleave.
 * What was asked for in one notebook is not done when another one is open by then: a copy has the same ids,
 * and the page would be deleted there. The user is told. `inAny` is for work that knows its own notebook, or has none.
 */
let turn: Promise<unknown> = Promise.resolve();
const inTurn = (work: () => Promise<unknown>, inAny = false) => {
  const { folder } = state;
  const done = turn.then(() => (inAny || state.folder === folder ? work() : toast("Your last change was not made, as another project was opened first."))).catch((error) => {
    unlock();
    toast(messageOf(error));
  });
  turn = done;
  return done;
};

/** New titles of pages that are not open, until they are on disk, each with its project. A failed one is tried again later. */
const renames = new Map<string, { folder: string; id: string; title: string }>();
const renameKey = (folder: string | null, id: string) => `${folder}\n${id}`;
let renamesAgain: ReturnType<typeof setTimeout> | undefined;
const saveRenames = async (): Promise<string | null> => {
  let problem: string | null = null;
  for (const [key, rename] of [...renames]) {
    const here = rename.folder === state.folder;
    if (here && !livePage(rename.id)) {
      renames.delete(key); // It went to the trash, where nothing can be renamed.
      continue;
    }
    try {
      const pages = await call((client) => client.updatePage(rename));
      if (renames.get(key) === rename) renames.delete(key);
      if (here) setPages(pages);
    } catch (error) {
      if (here) problem = messageOf(error);
      else {
        // Its project is closed, so trying again would not help.
        renames.delete(key);
        lost.push(messageOf(error));
        toast(`The new name ${rename.title || "Untitled"} was not saved. ${messageOf(error)}`);
      }
    }
  }
  set({ renaming: renames.size === 0 ? "saved" : problem === null ? "saving" : { error: problem } });
  clearTimeout(renamesAgain);
  // ponytail: a fixed pause between tries, like forever() below. Never a tight loop on a failing disk.
  if (renames.size > 0) renamesAgain = setTimeout(() => void inTurn(saveRenames, true), 1000);
  return problem;
};

const focusedNow = () => document.activeElement as HTMLElement | null;
/** A database cell or title saves when it loses the focus: let it, before the page changes under it. */
const endField = () => {
  const at = focusedNow();
  if (at?.matches?.("input, .dbp h1 [role=textbox]")) at.blur();
};
/** Finds what had the focus before typing was stopped. */
let left: () => HTMLElement | null | undefined = () => null;
/** Finds it again later. Ask before the field ends: a name being typed in the sidebar makes way for its row. */
const wayBack = (at = focusedNow()): typeof left => {
  const row = at?.closest?.<HTMLElement>("[data-row]")?.dataset.row;
  return () => (at?.isConnected ? at : row && document.querySelector<HTMLElement>(`[data-row="${row}"] .go`)) || null;
};
/** Stops typing and saves. Each result is null once that part is on disk, else the error. */
const settle = async (locked: true | "all" = true, back = wayBack()) => {
  left = back;
  await editor?.lock();
  endField();
  endRename?.(); // Without an editor nothing has taken the focus from it yet.
  set({ locked }); // At once, so that nothing new is typed while the rest is being saved.
  await saveCells(); // Now, not after this turn: the app may be closing.
  const renamed = await saveRenames();
  const saved = (await saver?.flush()) ?? null;
  await saveCells(); // Cells still take clicks while the text is being saved.
  return { renamed, saved };
};
const unlock = () => {
  if (!state.locked) return;
  set({ locked: false });
  editor?.unlock();
  // Once it can take the focus again. Not from anything that has it by now.
  setTimeout(() => document.activeElement === document.body && left()?.focus({ preventScroll: true }));
};
/** Like settle, but a failed save keeps the page open, where its error and Retry are shown. */
const leave = async () => {
  const { renamed, saved } = await settle();
  if (renamed !== null) toast(renamed); // About another page, so it does not hold this one.
  if (saved === null) return true;
  unlock();
  return false;
};

/** The page list as last saved. `state.pages` is this with the titles and cells that are still being saved. */
let onDisk: readonly Page[] = [];
const setPages = (pages: readonly Page[]) => {
  onDisk = pages;
  const { open } = state;
  const changed = cells.filter((cell) => cell.shown && cell.folder === state.folder);
  // A title or a cell on screen may be newer than the saved one.
  set({
    pages: pages.map((page) => {
      const title = page.id === open?.id ? open.title : renames.get(renameKey(state.folder, page.id))?.title;
      const next = title === undefined || title === page.title ? page : { ...page, title };
      return changed.reduce((now, cell) => {
        if (cell.id !== page.id) return now;
        const values = "on" in cell ? withLink(now.props, cell.column, cell.other, cell.on) : withCell(now.props, cell.column, cell.value);
        return values ? { ...now, props: writeProps(values) } : now; // Links that cannot be read: the engine says so.
      }, next);
    }),
  });
};
/** Shows a new title everywhere at once. */
const retitle = (id: string, title: string) => {
  const { open } = state;
  set({
    open: open?.id === id ? { ...open, title } : open,
    pages: state.pages.map((page) => (page.id === id ? { ...page, title } : page)),
  });
};

/** What the engine remembers for this project. */
let lastPage: string | null = null;
/** Never the same number twice, also across projects: a late save must not take another page's text for its own. */
let openings = 0;
/** Puts a page on screen. Whatever was open must have been settled first. `stay` leaves the sidebar over a narrow window. */
const show = async (id: string | null, focus?: "title" | "body", stay = false) => {
  const page = livePage(id);
  const opened = ++openings;
  if (!page) {
    saver = null;
    return set({ open: null, rowView: "details", status: "saved", locked: false });
  }
  const folder = state.folder!;
  // A database page has no text of its own: no editor, no saver. Its title is saved by renamePage.
  const saved = isDatabase(page) ? null : await call((client) => client.openPage({ folder, id: page.id }));
  let doc: object | null = null;
  let problem: string | null = null;
  try {
    if (saved !== null) doc = parseDoc(saved);
  } catch (error) {
    problem = messageOf(error);
  }
  const mine = makeSaver(
    async () => {
      const { open } = state;
      if (!read || open?.opened !== opened) throw new Error("the page is no longer open");
      const doc = JSON.stringify(read());
      const updatedAt = await call((client) => client.savePage({ folder, id: page.id, title: open.title, doc }));
      setPages(onDisk.map((each) => (each.id === page.id ? { ...each, title: open.title, updatedAt } : each)));
    },
    (status) => void (saver === mine && set({ status })),
  );
  saver = doc && mine;
  read = null; // Until this page's own editor is there. The last page's text must never land in this one.
  editor = null; // Nor may a focus meant for this page go to the last one.
  wanted = null;
  set({
    open: { id: page.id, title: page.title, doc, problem, opened },
    rowView: databaseOf(page) ? state.rowView : "details",
    status: "saved",
    locked: false,
    overlay: stay && state.overlay,
    ...unfoldedTo(page),
    recent: [page.id, ...state.recent.filter((each) => each !== page.id)].slice(0, 8),
  });
  if (lastPage !== page.id) {
    lastPage = page.id;
    call((client) => client.saveLastPage({ folder, id: page.id })).catch((error) => toast(messageOf(error)));
  }
  if (focus) focusSoon(focus);
};

/** The page view broke. Saves what was typed; after that the page counts as one that cannot be shown. */
export const pageFailed = async (error: unknown) => {
  const broken = state.open?.opened;
  if (read && (await saver?.flush())) return; // Not saved: the error and its Retry stay on screen.
  const { open } = state;
  if (!open || open.opened !== broken) return;
  saver = null;
  set({ open: { ...open, doc: null, problem: messageOf(error) }, status: "saved" });
};

/* ---------- pages ---------- */

export const openPage = (id: string, focus?: "title" | "body") =>
  inTurn(async () => {
    const page = livePage(id);
    if (page && isFolder(page)) return reveal(page);
    set({ panel: false });
    if (state.open?.id === id) {
      set({ overlay: false });
      if (focus) focusSoon(focus);
    } else if (livePage(id) && (await leave())) await show(id, focus);
  });

export const newPage = (parent: string | null = null) =>
  inTurn(async () => {
    if (!state.folder || !(await leave())) return;
    const folder = state.folder;
    const id = crypto.randomUUID();
    setPages(await call((client) => client.createPage({ folder, id, parent })));
    await show(id, "title");
  });

/** Adds a folder inside another one or at the top level, and starts typing its name. */
export const newFolder = (parent: string | null = null) =>
  inTurn(async () => {
    if (!state.folder) return;
    const folder = state.folder;
    const id = crypto.randomUUID();
    setPages(await call((client) => client.createPageFolder({ folder, id, parent })));
    set({ ...unfoldedTo(livePage(id)!), naming: `tree:${id}` });
  });

/** What lets the sidebar show a page: everything above it open. */
const unfoldedTo = (page: Page) => ({
  expanded: new Set([...state.expanded, ...ancestorsOf(state.pages, page).map((each) => each.id)]),
  folded: without(state.folded, "Pages"),
});
export const focusRow = (id: string) => document.querySelector<HTMLElement>(`[data-row="tree:${id}"] .go`)?.focus();
/** Shows a folder and what is in it in the sidebar. */
const reveal = (folder: Page) => {
  if (!sidebarShown(state)) toggleSidebar(true);
  const { expanded, folded } = unfoldedTo(folder);
  set({ expanded: expanded.add(folder.id), folded });
  setTimeout(() => focusRow(folder.id));
};

export const setOpenTitle = (title: string) => {
  const { open } = state;
  if (!open || open.title === title) return;
  if (renames.delete(renameKey(state.folder, open.id)) && renames.size === 0) set({ renaming: "saved" }); // Saved with the text from here on.
  retitle(open.id, title);
  saver?.edited();
};

type Change = { icon?: string; cover?: string | null; favorite?: boolean };
export const changePage = (id: string, change: Change) =>
  inTurn(async () => {
    const folder = state.folder!;
    setPages(await call((client) => client.updatePage({ folder, id, ...change })));
  });

/**
 * The open page's title is saved with its text; any other is changed directly. A field gives the `folder` it was made in:
 * it may end after another project was opened.
 */
export const renamePage = (id: string, title: string, folder = state.folder!) => {
  const here = folder === state.folder;
  if (here && state.open?.id === id && state.open.doc) return setOpenTitle(title);
  renames.set(renameKey(folder, id), { folder, id, title });
  if (here) {
    retitle(id, title);
    if (state.renaming === "saved") set({ renaming: "saving" });
  }
  void inTurn(async () => {
    const problem = await saveRenames();
    if (problem !== null) toast(problem);
  }, true);
};

export const movePage = (id: string, parent: string | null, before: string | null) =>
  inTurn(async () => {
    const folder = state.folder!;
    setPages(await call((client) => client.movePage({ folder, id, parent, before })));
    const page = livePage(id);
    if (parent && page) set(unfoldedTo(page));
  });

export const trashPage = (id: string) =>
  inTurn(async () => {
    const page = livePage(id);
    const was = livePage(state.open?.id ?? null);
    if (!page) return;
    const closing = was !== null && (was.id === id || ancestorsOf(state.pages, was).includes(page));
    if (closing && !(await leave())) return; // Its last words must be on disk before it goes.
    const folder = state.folder!;
    setPages(await call((client) => client.trashPage({ folder, id })));
    const undo = () => void restorePage(id, closing ? was.id : null);
    toast(`Deleted ${titleOf(page)}`, undo);
    if (!closing) return;
    try {
      await show(pageAt(livePage(page.parent)));
    } catch (error) {
      await show(null); // The deleted page must not stay open for typing.
      toast(messageOf(error), undo);
    }
  });

export const restorePage = (id: string, reopen: string | null = null) =>
  inTurn(async () => {
    const folder = state.folder!;
    setPages(await call((client) => client.restorePage({ folder, id })));
    set({ toast: null }); // Its Undo may be about this page.
    if (state.open === null || reopen) if (await leave()) await show(reopen ?? pageAt(livePage(id)));
  });

export const deleteForever = (id: string) =>
  inTurn(async () => {
    const folder = state.folder!;
    setPages(await call((client) => client.deletePage({ folder, id })));
    set({ toast: null });
  });

/* ---------- databases ---------- */
// A database is a page with a schema (read it with readSchema); its rows are pages: rowsOf(pages, id).
// Rows are renamed with renamePage and deleted with trashPage, which offers Undo like any page.

export const isDatabase = (page: Page) => schemaOf(page) !== null;
/** The database a page is a row of, or null. */
export const databaseOf = (page: Page | null | undefined) => {
  const parent = page?.props != null ? livePage(page.parent) : null;
  return parent && isDatabase(parent) ? parent : null;
};

/** Opens a row in the panel beside its database; on a narrow window, as a full page. */
export const openRow = (id: string, focus?: "title" | "body") =>
  inTurn(async () => {
    set({ panel: !state.narrow });
    if (focus && id === newest) {
      newest = null;
      set({ rowView: "details" }); // To be given its name. It has no history yet.
    }
    if (state.open?.id === id) {
      if (focus) focusSoon(focus);
    } else if (livePage(id) && (await leave())) await show(id, focus);
  });

/** Adds a database with Name, Status and Date and one empty row, and opens it unless `open` is false. Its id, or null. */
export const newDatabase = (parent: string | null = null, open = true) => {
  const id = crypto.randomUUID();
  return inTurn(async () => {
    if (!state.folder || (open && !(await leave()))) return;
    const folder = state.folder;
    setPages(await call((client) => client.createDatabase({ folder, id, parent })));
    if (open) await show(id, "title");
  }).then(() => (livePage(id) ? id : null));
};

/** The row that was just added. */
let newest: string | null = null;
/** Adds an empty row at the bottom of a database. Its id, or null. */
export const newRow = (database: string) => {
  const id = crypto.randomUUID();
  return inTurn(async () => {
    const folder = state.folder!;
    setPages(await call((client) => client.createPage({ folder, id, parent: database })));
    newest = id;
  }).then(() => (livePage(id) ? id : null));
};

/** One cell of a row; null empties it. The Name column is the title: use renamePage, also for what `folder` is. */
export const setCell = (id: string, column: string, value: Cell, folder = state.folder!) => {
  const shown = folder === state.folder && showsAtOnce(id, column);
  // With its notebook: another one may be open by the time it is saved, and a copy has the same ids.
  cells.push({ folder, id, column, value, shown });
  if (shown) setPages(onDisk);
  return inTurn(saveCells, true);
};
/**
 * Adds or takes away one link of a row, from either side of the column. One link at a time and never a list, so
 * links that cannot be seen (to a row in the trash) stay. Shows at once also in a sorted or filtered database:
 * the click is in the list of rows, not in the table under it.
 */
export const setLink = async (row: string, side: Side, other: string, on: boolean): Promise<void> => {
  if (state.locked) return;
  const [id, to] = side.from === undefined ? [row, other] : [other, row]; // Only the main side is stored.
  cells.push({ folder: state.folder!, id, column: side.id, other: to, on, shown: true });
  setPages(onDisk);
  await inTurn(saveCells, true);
};
/** Cell values and links not on disk yet, in the order they were made. Leaving a page saves them in its own turn. */
const cells: ({ folder: string; id: string; column: string; shown: boolean } & ({ value: Cell } | { other: string; on: boolean }))[] = [];
/** Why cells could not be saved, oldest first. Closing and changing the notebook ask about those that failed on the way. */
const lost: string[] = [];
/** What a cell holds or is about to: the last value given to it, on screen or not. */
export const latestCell = (id: string, column: Column): Cell => {
  const waiting = cells.findLast((cell) => cell.folder === state.folder && cell.id === id && cell.column === column.id);
  if (waiting && "value" in waiting) return waiting.value;
  const page = livePage(id);
  return page && cellOf(page, column);
};
/** Tries every cell: one that cannot be saved is told in a toast and does not hold the others. */
const saveCells = async () => {
  for (let cell = cells[0]; cell; cell = cells[0]) {
    const { folder, id, column } = cell;
    let pages: readonly Page[] | null = null;
    try {
      pages = await call((client) =>
        "on" in cell ? client.setLink({ folder, row: id, column, other: cell.other, on: cell.on }) : client.setCell({ folder, id, column, value: cell.value }),
      );
    } catch (error) {
      lost.push(messageOf(error));
      toast(messageOf(error));
    }
    cells.shift();
    setPages((folder === state.folder && pages) || onDisk); // When it cannot be saved, the value on disk comes back.
  }
};
/**
 * Whether a new value, and every formula that uses it, shows before the engine has answered. Waiting means drawing
 * a long table twice, and one drawing takes up to 40 ms in WebKit. Not a text: when it cannot be saved, what was
 * typed must stay in its field. Not in a sorted or filtered database: the rows would move under the very mouse
 * press that ended the edit.
 */
const showsAtOnce = (id: string, column: string) => {
  const schema = schemaOf(databaseOf(livePage(id)));
  if (!schema || schema === "unreadable") return false;
  const type = schema.columns.find((each) => each.id === column)?.type;
  const moves = Object.values(schema.tabs).some((tab) => tab.sort !== null || Object.keys(tab.filter).length > 0);
  return !moves && type !== undefined && type !== "text" && type !== "url";
};

/* The history of the open row. */

let asked = 0;
/** Reads it again. What is on screen stays until the answer, and one that comes too late is dropped. */
export const loadHistory = async () => {
  const { folder, open } = state;
  if (!folder || !open) return;
  const { id } = open;
  const mine = ++asked;
  const answer = (changes: readonly Entry[] | null, problem: string | null) => {
    if (mine === asked && state.folder === folder && state.open?.id === id) set({ history: { id, changes, problem } });
  };
  try {
    await saver?.flush(); // So what was just typed is in it. When that fails, the page says so itself.
    answer(await call((client) => client.history({ folder, id })), null);
  } catch (error) {
    answer(state.history?.id === id ? state.history.changes : null, messageOf(error));
  }
};

/**
 * After a title was restored on disk, and before the new list: an open title and a waiting rename count as newer than the list.
 * They give way, unless the title was changed after Restore was pressed. Then that one is saved again.
 */
const settleTitle = (id: string, restored: string | undefined, now: string | undefined, before: string | undefined) => {
  const open = state.open?.id === id ? state.open : null;
  const folder = state.folder!;
  const key = renameKey(folder, id);
  if (now !== before && now !== undefined) {
    if (open?.doc) saver?.edited();
    else {
      renames.set(key, { folder, id, title: now }); // Its own turn comes after this one.
      set({ renaming: "saving" });
    }
    return;
  }
  if (renames.delete(key) && renames.size === 0) set({ renaming: "saved" });
  if (open && restored !== undefined) set({ open: { ...open, title: restored } });
};
/** Puts back what an entry of the open row's history changed. Whether it did. */
export const restoreChange = async (change: Entry) => {
  const { open } = state;
  if (!open || state.locked || state.restoring) return false;
  const { id } = open;
  const shown = () => (state.open?.id === id ? state.open.title : pageById(state.pages, id)?.title);
  const before = shown();
  set({ restoring: true });
  let done = false;
  await inTurn(async () => {
    const folder = state.folder!;
    try {
      const unsaved = await saver?.flush();
      if (unsaved) throw new Error(unsaved);
      const pages = await call((client) => client.restoreChange({ folder, id, change: change.id }));
      if (change.kind === "title") settleTitle(id, pageById(pages, id)?.title, shown(), before);
      setPages(pages);
      done = true;
    } catch (error) {
      await loadHistory();
      throw error;
    }
  });
  set({ restoring: false });
  return done;
};

/**
 * Every column, choice and tab change: add, rename, change type, reorder, choices, filter, sort,
 * group and date column. Pass the whole next schema. A changed type keeps only values that fit.
 */
export const changeSchema = (id: string, schema: DatabaseSchema) =>
  inTurn(async () => {
    const folder = state.folder!;
    setPages(await call((client) => client.setSchema({ folder, id, schema })));
  });

/** Changes the schema as it is when this change gets its turn, so quick changes never undo each other. */
export const editSchema = (id: string, change: (schema: DatabaseSchema) => DatabaseSchema) =>
  inTurn(async () => {
    const schema = schemaIn(id);
    if (!schema) return;
    const folder = state.folder!;
    setPages(await call((client) => client.setSchema({ folder, id, schema: change(schema) })));
  });

/** `editSchema` for a form that stays open when saving fails: gives back why, or null once it is on disk. */
export const trySchema = async (id: string, change: (schema: DatabaseSchema) => DatabaseSchema) => {
  let problem: string | null = null;
  await inTurn(async () => {
    try {
      const schema = schemaIn(id);
      if (!schema) throw new Error("This database can no longer be changed.");
      const folder = state.folder!;
      setPages(await call((client) => client.setSchema({ folder, id, schema: change(schema) })));
    } catch (error) {
      problem = messageOf(error);
    }
  });
  return problem;
};

const schemaIn = (database: string) => {
  const schema = readSchema(livePage(database)?.schema);
  return schema === "unreadable" ? null : schema;
};

/** Deletes a column, with Undo in a toast. Its values stay stored, so Undo brings them back too. */
export const deleteColumn = (database: string, column: string) =>
  inTurn(async () => {
    const schema = schemaIn(database);
    const at = schema?.columns.findIndex((each) => each.id === column) ?? -1;
    const gone = schema?.columns[at];
    if (!schema || !gone || gone.type === "title") return;
    const folder = state.folder!;
    const columns = schema.columns.filter((each) => each.id !== column);
    setPages(await call((client) => client.setSchema({ folder, id: database, schema: { ...schema, columns } })));
    toast(`Deleted column ${gone.name || "Untitled"}`, () => void putColumnBack(database, gone, at));
  });

const putColumnBack = (database: string, column: Column, at: number) =>
  inTurn(async () => {
    set({ toast: null });
    const schema = schemaIn(database);
    if (!schema || schema.columns.some((each) => each.id === column.id)) return;
    const columns = schema.columns.toSpliced(at, 0, column);
    const folder = state.folder!;
    setPages(await call((client) => client.setSchema({ folder, id: database, schema: { ...schema, columns } })));
  });

/** Hides the other side of a link in the database it shows in. It says where to show it again, as the column that would is elsewhere. */
export const hideSide = (side: Side) => {
  const put = async (back: string | null) => {
    const schema = schemaIn(side.from!);
    const main = schema?.columns.find((column) => column.id === side.id);
    if (!schema || !main || (main.back === null) === (back === null)) return null; // Shown or hidden again in the meantime.
    const folder = state.folder!;
    const columns = schema.columns.map((column) => (column === main ? { ...column, back } : column));
    setPages(await call((client) => client.setSchema({ folder, id: side.from!, schema: { ...schema, columns } })));
    return main;
  };
  return inTurn(async () => {
    const main = await put(null);
    if (!main) return;
    const [here, there] = [main.target!, side.from!].map((id) => titleOf(livePage(id) ?? { title: "" }));
    toast(`Hid ${main.back || "Untitled"}. To see it again, choose “Show in ${here}” in the menu of the column ${main.name || "Untitled"} in ${there}.`, () =>
      void inTurn(async () => {
        set({ toast: null });
        await put(main.back ?? "");
      }),
    );
  });
};

export const search = async (query: string) => {
  await saver?.flush(); // So what was just typed can be found.
  const folder = state.folder!;
  return call((client) => client.search({ folder, query }));
};

export const followLink = (href: string) => {
  if (!href.startsWith("page:")) {
    call((client) => client.openLink({ url: href })).catch((error) => toast(messageOf(error)));
    return;
  }
  const id = href.slice("page:".length);
  if (livePage(id)) void openPage(id);
  else toast(linkProblem(id)!);
};
/** Why a page link leads nowhere, or null when it works. */
export const linkProblem = (id: string) =>
  livePage(id) ? null : state.pages.some((page) => page.id === id) ? "This page is in the trash" : "This page was deleted";

/* ---------- this Mac ---------- */

/** Gives null once they are on disk, else what went wrong. A `panelWidth` of null takes the chosen one away. */
export const changeSettings = async ({ panelWidth, ...change }: Partial<Omit<Settings, "panelWidth">> & { panelWidth?: number | null }) => {
  const { panelWidth: before = null, ...rest } = state.settings;
  const width = panelWidth === undefined ? before : panelWidth;
  const settings: Settings = { ...rest, ...change, ...(width !== null && { panelWidth: width }) };
  set({ settings });
  try {
    await call((client) => client.saveSettings(settings));
  } catch (error) {
    toast(messageOf(error));
    return messageOf(error);
  }
  return null;
};
/** The theme on screen is newer than the saved one. */
let themeTried = false;
/** Shows a theme at once. `keepTheme` saves it, when its panel closes or the app quits, not at every move of the pointer. */
export const tryTheme = (change: Partial<Theme>) => {
  set({ theme: { ...state.theme, ...change } });
  themeTried = true;
};
export const keepTheme = async () => {
  const { folder, theme } = state;
  if (!themeTried || !folder) return null;
  try {
    await call((client) => client.saveTheme({ folder, theme }));
  } catch (error) {
    toast(messageOf(error));
    return messageOf(error);
  }
  if (state.theme === theme) themeTried = false; // Else it was changed again meanwhile.
  return null;
};
/** Asks for the desktop behind the window. Where there is none, or it fails, the window stays solid. */
export const showBackdrop = (backdrop: Backdrop) =>
  call((client) => client.setBackdrop({ backdrop })).then(
    (glass) => set({ glass }),
    () => set({ glass: false }),
  );

export const toggleSection = (name: Section) =>
  set({ folded: state.folded.has(name) ? without(state.folded, name) : new Set([...state.folded, name]) });
export const toggleExpanded = (id: string, open = !state.expanded.has(id)) => {
  const expanded = new Set(state.expanded);
  if (open) expanded.add(id);
  else expanded.delete(id);
  set({ expanded });
};

export const sidebarShown = (state: State) => (state.narrow ? state.overlay : state.settings.sidebarOpen);
/** What had the focus before the sidebar came to lie over the page. */
let behind: HTMLElement | null = null;
export const toggleSidebar = (open = !sidebarShown(state)) => {
  if (!state.narrow) return changeSettings({ sidebarOpen: open });
  if (open && !state.overlay) {
    behind = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    behind?.blur(); // Ends an IME composition with its text, before the page stops taking input.
  }
  set({ overlay: open });
};
/** Gives the focus back when the sidebar has gone and nothing else took it. */
export const focusBehind = () => {
  if (focusWanted()) return;
  if (document.activeElement !== null && document.activeElement !== document.body) return;
  const to = behind?.isConnected && behind !== document.body ? behind : document.getElementById("openside");
  to?.focus({ preventScroll: true });
};

/* ---------- projects ---------- */

/** The folders and pages that were open in the sidebar, by project. For this session only. */
const unfolded = new Map<string, State["expanded"]>();

const openWorkspace = async (next: Workspace, focus?: "title" | "body") => {
  const { folder, pages, projects, newProjectIn, settings, notice, theme } = next;
  if (state.folder) unfolded.set(state.folder, state.expanded);
  onDisk = pages;
  saver = null;
  themeTried = false;
  lastPage = next.lastPage;
  asked++; // A history that is still on its way is of the project before.
  newest = null;
  // No Undo stays: it would act on this project, and a copy has the same ids. Why a save failed must still be read.
  const toast = state.toast?.undo ? null : state.toast;
  const expanded = unfolded.get(folder ?? "") ?? new Set<string>();
  // Locked until its page is there, so that no "No pages" shows meanwhile.
  set({ ready: true, folder, projects, newProjectIn, pages, settings, theme, notice, status: "saved", renaming: "saved", open: null, rowView: "details", history: null, recent: [], expanded, folded: new Set(), dialog: null, naming: null, locked: true, toast });
  try {
    await show(pageAt(livePage(lastPage)), focus, !focus);
  } catch (error) {
    set({ notice: notice ?? messageOf(error), locked: false });
  }
};

/**
 * Leaves the open project for the one that `open` gives. Saves everything first; what cannot be saved goes to `open` as
 * the reason, and the user is asked. Gives why it failed, or null. `wanted` is asked again after saving.
 * Nothing in the sidebar or on the page can be changed until the next page is there or this one is back.
 */
const changeProject = async (open: (unsaved: string | null) => Promise<Workspace | null>, focus?: "title" | "body", wanted?: () => boolean): Promise<string | null> => {
  const before = lost.length;
  const back = wayBack();
  if (wanted?.() !== false) endField(); // Here already, so that what it saves gets its turn before this.
  let problem: string | null = null;
  await inTurn(async () => {
    if (wanted?.() === false) return;
    if (state.dialog !== "projects" && state.dialog !== "new-project") set({ dialog: null }); // The others change this project.
    const { renamed, saved } = await settle("all", back); // No edits may land between the save and the switch.
    const theme = await keepTheme();
    const unsaved = saved ?? renamed ?? lost[before] ?? theme;
    const asked = [...renames];
    try {
      const next = wanted?.() === false ? null : await open(unsaved);
      if (next) {
        for (const [key, rename] of asked) if (renames.get(key) === rename) renames.delete(key); // Given up on by the user.
        return await openWorkspace(next, focus);
      }
    } catch (error) {
      problem = messageOf(error);
    }
    unlock(); // Cancelled or failed: the page keeps its text, saved or not.
  }, true);
  return problem;
};
/** On the page, where it can be read behind no sidebar. */
const tell = (problem: string | null) => void (problem !== null && set({ notice: problem, overlay: false }));

/** The project of the list that was asked for last. Null once something else was. */
let latest: string | null = null;
let choosing = false;
export const changeFolder = async () => {
  if (choosing) return; // One folder window is enough.
  choosing = true;
  latest = null;
  tell(await changeProject((unsaved) => wait((client) => client.chooseFolder({ unsaved }))));
  choosing = false;
};

/**
 * Opens a project of the list. Of several asked for quickly only the last counts; one that is on its way already may be
 * passed through. With `focus` the caret goes to the page, else it stays where it is. Gives why it failed, or null.
 */
export const switchProject = (folder: string, focus?: "body") => {
  latest = folder;
  const done = changeProject((unsaved) => wait((client) => client.switchProject({ folder, unsaved })), focus, () => latest === folder && state.folder !== folder);
  void done.then((problem) => void (problem !== null && lookAgain(folder)));
  return done;
};
/** Its folder may be gone, which the list then shows. Only this one: the rest of the list may be newer here. */
const lookAgain = async (folder: string) => {
  const found = (await call((client) => client.listProjects()).catch(() => [])).find((each) => each.folder === folder);
  if (found) set({ projects: state.projects.map((each) => (each.folder === folder ? found : each)) });
};
export const goToProject = async (folder: string, focus?: "body") => tell(await switchProject(folder, focus));

/** `parent` is what `pickProjectParent` gave, or null for `newProjectIn`. Gives why it failed, or null. */
export const createProject = (name: string, parent: string | null) => {
  latest = null;
  return changeProject((unsaved) => wait((client) => client.createProject({ name, parent, unsaved })), "title");
};
export const pickProjectParent = () => wait((client) => client.pickProjectParent());

/** These two work on any project of the list. They give why it failed, or null. */
export const updateProject = (folder: string, change: { name?: string; icon?: string }) => listAfter(call((client) => client.updateProject({ folder, ...change })));
export const removeProject = (folder: string) => listAfter(call((client) => client.removeProject({ folder })));
const listAfter = (projects: Promise<readonly Project[]>) =>
  projects.then(
    (projects) => (set({ projects }), null),
    (error) => messageOf(error),
  );

/* ---------- from the app itself ---------- */

/** Closes the open formula editor, or gives false when that would lose changed text. */
let leaveEditor: (() => boolean) | null = null;
/** For the editor while it is open. Gives back how to stop. */
export const onLeave = (leave: () => boolean) => {
  leaveEditor = leave;
  return () => {
    leaveEditor = null;
  };
};

export const runCommand = (command: Command) => {
  if (command.startsWith("project-")) {
    // Also while a page is being saved, so that Ctrl+1 and then Ctrl+2 ends on the second.
    const project = state.projects[Number(command.slice("project-".length)) - 1];
    if (project && leaveEditor?.() !== false) void goToProject(project.folder, "body");
    return;
  }
  if (command === "all-projects" || command === "new-project") {
    // Also with no project open, or with one on its way.
    if (leaveEditor?.() !== false) set({ dialog: command === "new-project" ? command : state.dialog === "projects" ? null : "projects" });
    return;
  }
  if (state.locked) return;
  if (command === "undo" || command === "redo") {
    const at = document.activeElement;
    // Not from a tick box, which has no typing of its own to take back.
    if ((at instanceof HTMLInputElement && at.type !== "checkbox") || at instanceof HTMLTextAreaElement) document.execCommand(command);
    // The page behind a dialog is not what the user is looking at, nor is the text of an open row while the focus is in a
    // table, a board or a list of properties: a tick there has no undo, and must not take back a sentence instead. Nor is text
    // that is hidden behind the row's history.
    else if (!state.dialog && !at?.closest("[role=dialog], [role=alertdialog], [role=menu], .dbp, .props") && state.rowView === "details") editor?.[command]();
  } else if (!state.folder) return;
  else if (command === "toggle-sidebar") toggleSidebar();
  else if (leaveEditor?.() === false) return;
  else if (command === "search") set({ dialog: state.dialog === "search" ? null : "search" });
  else if (command === "new-page") {
    set({ dialog: null });
    void newPage();
  }
};

/** Repeats for as long as the app runs. After an error it waits a moment, so it can neither stop nor spin. */
const forever = async (step: () => Promise<unknown>) => {
  for (;;) {
    try {
      await step();
    } catch (error) {
      console.error(error);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
};
const answerCommand = async () => runCommand(await wait((client) => client.nextCommand()));
const answerCloseRequest = async () => {
  await wait((client) => client.closeRequested());
  wait((client) => client.closeSeen()).catch(console.error); // At once, before waiting for a turn.
  let failed: unknown = null;
  const before = lost.length;
  await inTurn(async () => {
    // Whatever goes wrong here, the app must hear that not everything was saved.
    const unsaved = await settle("all").then(({ renamed, saved }) => saved ?? renamed ?? lost[before] ?? null, messageOf);
    const theme = await keepTheme(); // Also when something else failed.
    try {
      await wait((client) => client.flushed({ error: unsaved ?? theme })); // Returns only if the user keeps editing.
    } catch (problem) {
      // The editor stays locked, so no caret lands in a window that is going away.
      if (problem === quitting) return;
      failed = problem;
    }
    unlock();
  }, true);
  if (failed) throw failed;
};

export const start = () => {
  void forever(answerCloseRequest);
  void forever(answerCommand);
  const newDay = () => {
    const today = iso(new Date());
    if (today !== state.today) set({ today });
  };
  addEventListener("focus", newDay);
  addEventListener("visibilitychange", newDay); // Comes up from the document.
  // A reload is not offered anywhere, but if one happens this still hands over the last words.
  addEventListener("pagehide", () => void (saver?.isDirty() && saver.flush()));
  void inTurn(async () => {
    try {
      await openWorkspace(await call((client) => client.load()));
    } catch (error) {
      set({ ready: true, notice: messageOf(error) });
    }
  });
};
