import { afterAll, beforeEach, expect, mock, spyOn, test } from "bun:test";
import type { Cell, Change, Column, Page, Project, Settings, Theme, Workspace } from "../api.ts";
import { columnOf } from "../links.ts";
import { newSchema, readProps, readSchema, withCell, withLink, writeProps, writeSchema } from "../pages.ts";
import { projectName } from "../project.ts";
import { EMPTY_DOC } from "../text.ts";
import { PLAIN } from "../theme.ts";
import "./editor/schema.ts"; // Before the stand-in below, which the editor would take for a real window.

// The store runs in the window. This is the little of it that it needs.
const body = {};
Object.assign(globalThis, {
  matchMedia: () => ({ matches: false, addEventListener() {} }),
  document: { activeElement: body, body },
  addEventListener() {},
  requestAnimationFrame() {},
});
afterAll(() => {
  for (const name of ["matchMedia", "document", "addEventListener", "requestAnimationFrame"]) Reflect.deleteProperty(globalThis, name);
});

const page = (id: string, title = id): Page => ({
  id, title, parent: null, position: 0, icon: "doc", cover: null, favorite: false, createdAt: 0, updatedAt: 0, deletedAt: null, kind: "page",
});
let pages: Page[] = [];
let log: string[] = [];
const fail = { setCell: "", setLink: "", setSchema: "", updatePage: false, openPage: "", nextCommand: 0, flushed: 0, saveTheme: false, savePage: "", switchProject: "" };
let onDisk: Settings;
/** What the engine answers for a row's history, and when. */
let history: (id: string) => Promise<readonly Change[]> = async () => [];
let themeOnDisk: Theme;
let saves = 0;
let projects: Project[] = [];
let close = Promise.withResolvers<void>();
let command = Promise.withResolvers<string>();
const settings = { theme: "system", sidebarWidth: 260, sidebarOpen: true } as const;
const plain = { lastPage: null, theme: { look: PLAIN, accent: "graphite" }, settings, projects: [], newProjectIn: null, notice: null } as const;

const engine = {
  load: async (): Promise<Workspace> => ({ folder: "/notes", pages, ...plain }),
  openPage: async ({ id }: { id: string }) => {
    if (fail.openPage === id) throw new Error("cannot read it");
    return id === "odd" ? "{}" : EMPTY_DOC;
  },
  updatePage: async ({ folder, id, title }: { folder: string; id: string; title: string }) => {
    await Bun.sleep(5);
    if (folder !== store.getState().folder) throw new Error(`${folder} is not open`);
    if (fail.updatePage) throw new Error("disk full");
    log.push(`renamed ${id} ${title}`);
    return (pages = pages.map((each) => (each.id === id ? { ...each, title } : each)));
  },
  trashPage: async ({ id }: { id: string }) => (pages = pages.map((each) => (each.id === id ? { ...each, deletedAt: 1 } : each))),
  restorePage: async ({ id }: { id: string }) => (pages = pages.map((each) => (each.id === id ? { ...each, deletedAt: null } : each))),
  movePage: async ({ id, parent }: { id: string; parent: string | null }) => (pages = pages.map((each) => (each.id === id ? { ...each, parent } : each))),
  setSchema: async ({ id, schema }: { id: string; schema: object }) => {
    if (fail.setSchema) throw new Error(fail.setSchema);
    return (pages = pages.map((each) => (each.id === id ? { ...each, schema: writeSchema(schema as never) } : each)));
  },
  setCell: async ({ folder, id, column, value }: { folder: string; id: string; column: string; value: Cell }) => {
    await Bun.sleep(5);
    if (fail.setCell && column === "n") throw new Error(fail.setCell);
    log.push(`cell ${folder} ${column}`);
    return (pages = pages.map((each) => (each.id === id ? { ...each, props: writeProps(withCell(each.props, column, value)) } : each)));
  },
  /** `fail.setLink` names the other row whose link cannot be saved. Refuses what cannot be read, as the engine does. */
  setLink: async ({ folder, row, column, other, on }: { folder: string; row: string; column: string; other: string; on: boolean }) => {
    await Bun.sleep(5);
    const next = withLink(pages.find((each) => each.id === row)!.props, column, other, on);
    if (!next || fail.setLink === other) throw new Error("no link");
    log.push(`link ${folder} ${row} ${other} ${on ? "on" : "off"}`);
    return (pages = pages.map((each) => (each.id === row ? { ...each, props: writeProps(next) } : each)));
  },
  history: async ({ id }: { id: string }) => history(id),
  /** Puts back the title "before". */
  restoreChange: async ({ folder, id, change }: { folder: string; id: string; change: number }) => {
    await Bun.sleep(5);
    if (change < 0) throw new Error("the row already has this name");
    log.push(`restored ${folder} ${id} ${change}`);
    return (pages = pages.map((each) => (each.id === id ? { ...each, title: "before" } : each)));
  },
  createPage: async ({ id, parent }: { id: string; parent: string | null }) => (pages = [...pages, { ...page(id, ""), parent, ...(parent && { props: writeProps({}) }) }]),
  chooseFolder: async ({ unsaved }: { unsaved: string | null }): Promise<Workspace> => {
    log.push(`choose ${unsaved}`);
    await Bun.sleep(20);
    return { folder: "/copy", pages, ...plain };
  },
  switchProject: async ({ folder, unsaved }: { folder: string; unsaved: string | null }): Promise<Workspace> => {
    log.push(`switch ${folder} ${unsaved}`);
    await Bun.sleep(10);
    if (fail.switchProject) throw new Error(fail.switchProject);
    return { ...plain, folder, pages, lastPage: "b" };
  },
  savePage: async ({ folder, id, title }: { folder: string; id: string; title: string }) => {
    await Bun.sleep(5);
    if (fail.savePage) throw new Error(fail.savePage);
    log.push(`saved ${folder} ${id} ${title}`);
    pages = pages.map((each) => (each.id === id ? { ...each, title } : each));
    return 1;
  },
  listProjects: async () => projects,
  saveSettings: async (next: Settings) => {
    await Bun.sleep(5);
    onDisk = next;
  },
  saveLastPage: async () => {},
  saveTheme: async ({ folder, theme }: { folder: string; theme: Theme }) => {
    await Bun.sleep(5);
    if (fail.saveTheme) throw new Error("disk full");
    log.push(`theme ${folder}`);
    themeOnDisk = theme;
    saves++;
  },
  closeRequested: () => close.promise,
  closeSeen: async () => void log.push("seen"),
  flushed: async ({ error }: { error: string | null }) => {
    log.push(`flushed ${error}`);
    if (fail.flushed-- > 0) throw new Error("no answer");
    close = Promise.withResolvers();
  },
  nextCommand: async () => {
    if (fail.nextCommand-- > 0) throw new Error("no answer");
    const next = await command.promise;
    command = Promise.withResolvers();
    return next;
  },
};
const call = async (use: (client: never) => unknown) => use(engine as never);
mock.module("./client.ts", () => ({ call, wait: call, quitting: new Error("quitting") }));
const store = await import("./store.ts");
const until = async (done: () => boolean) => {
  for (let i = 0; i < 400 && !done(); i++) await Bun.sleep(5);
  expect(done()).toBe(true);
};

let started = false;
beforeEach(async () => {
  pages = [page("a"), page("b"), page("odd")];
  log = [];
  history = async () => [];
  Object.assign(fail, { setCell: "", setLink: "", setSchema: "", updatePage: false, openPage: "", nextCommand: 0, flushed: 0, saveTheme: false, savePage: "", switchProject: "" });
  if (!started) {
    started = true;
    store.start();
    await until(() => store.getState().open?.id === "a");
  }
  store.set({ folder: "/notes", pages, toast: null, dialog: null, open: null, notice: null });
  await store.openPage("a");
});
const titleIn = (id: string) => store.getState().pages.find((each) => each.id === id)?.title;

test("a rename still being typed is saved before the app closes", async () => {
  store.setRenameEnd(() => (store.setRenameEnd(null), store.renamePage("b", "new name")));
  close.resolve();
  await until(() => log.length === 3);
  expect(log).toEqual(["seen", "renamed b new name", "flushed null"]);
});

test("a rename that cannot be saved is reported when closing, kept, and saved later", async () => {
  fail.updatePage = true;
  store.setRenameEnd(() => (store.setRenameEnd(null), store.renamePage("b", "kept")));
  close.resolve();
  await until(() => log.length === 2);
  expect(log).toEqual(["seen", "flushed disk full"]);
  expect(titleIn("b")).toBe("kept");
  fail.updatePage = false;
  await Bun.sleep(20);
  log = [];
  close.resolve();
  await until(() => log.includes("flushed null"));
  expect(pages[1]!.title).toBe("kept");
});

test("a rename that keeps failing shows as not saved, and is tried again by itself", async () => {
  fail.updatePage = true;
  store.renamePage("b", "later");
  await until(() => typeof store.getState().renaming === "object");
  fail.updatePage = false;
  await until(() => log.includes("renamed b later"));
  await until(() => store.getState().renaming === "saved");
});

test("renaming a page that cannot be shown shows the new title at once", async () => {
  await store.openPage("odd");
  expect(store.getState().open).toMatchObject({ id: "odd", doc: null });
  store.renamePage("odd", "new");
  expect([store.getState().open!.title, titleIn("odd")]).toEqual(["new", "new"]);
  await until(() => log.includes("renamed odd new"));
  expect(titleIn("odd")).toBe("new");
});

test("a deleted page does not stay open when the next one cannot be read", async () => {
  fail.openPage = "b";
  await store.trashPage("a");
  expect(store.getState().open).toBeNull();
  expect(store.getState().toast).toMatchObject({ text: "cannot read it" });
  expect(store.getState().toast!.undo).toBeFunction(); // Undo is still offered.
});

test("one error ends neither the menu commands nor closing", async () => {
  const quiet = spyOn(console, "error").mockImplementation(() => {});
  fail.flushed = 1;
  close.resolve();
  await until(() => log.filter((each) => each === "flushed null").length === 2);
  fail.nextCommand = 1;
  command.resolve("search");
  await until(() => store.getState().dialog === "search");
  await until(() => fail.nextCommand < 0);
  command.resolve("search");
  await until(() => store.getState().dialog === null);
  quiet.mockRestore();
});

test("a deleted column comes back in its place with Undo, and so does a deleted row", async () => {
  const schema = newSchema();
  pages = [...pages, { ...page("db"), schema: writeSchema(schema) }, { ...page("row"), parent: "db", props: writeProps({}) }];
  store.set({ pages });
  const names = () => (readSchema(store.getState().pages.find((each) => each.id === "db")!.schema) as typeof schema).columns.map((column) => column.name);
  await store.deleteColumn("db", schema.columns[1]!.id);
  expect(names()).toEqual(["Name", "Date"]);
  store.getState().toast!.undo!();
  await until(() => names().length === 3);
  expect(names()).toEqual(["Name", "Status", "Date"]);
  expect(store.getState().toast).toBeNull();

  await store.trashPage("row");
  expect(store.livePage("row")).toBeNull();
  store.getState().toast!.undo!();
  await until(() => store.livePage("row") !== null);
});

test("a schema change that is refused is told to its form, not in a toast, and works on what was saved before it", async () => {
  const schema = newSchema();
  pages = [...pages, { ...page("db"), schema: writeSchema(schema) }];
  store.set({ pages });
  const named = (name: string) => (now: typeof schema) => ({ ...now, columns: now.columns.map((column, i) => (i === 1 ? { ...column, name: column.name + name } : column)) });
  fail.setSchema = "refused";
  expect<string | null>(await store.trySchema("db", named("x"))).toBe("refused");
  expect<string | null>(await store.trySchema("gone", named("x"))).toBe("This database can no longer be changed.");
  expect(store.getState().toast).toBeNull();
  fail.setSchema = "";
  const both = [store.editSchema("db", named(" one")), store.trySchema("db", named(" two"))];
  expect((await Promise.all(both))[1]).toBeNull();
  expect((readSchema(store.getState().pages.at(-1)!.schema) as typeof schema).columns[1]!.name).toBe("Status one two");
});

/** A database `db` with a number `n` and a text `t`, sorted or not, and its row `row` with n = 1. */
const withRow = async (sorted = false) => {
  const schema = newSchema();
  const columns: Column[] = [...schema.columns, { id: "n", name: "N", type: "number" }, { id: "t", name: "T", type: "text" }];
  const table = { ...schema.tabs.table, sort: sorted ? { column: "n", desc: false } : null };
  pages = [...pages, { ...page("db"), schema: writeSchema({ columns, tabs: { ...schema.tabs, table } }) }, { ...page("row"), parent: "db", props: writeProps({ n: 1 }) }];
  await store.restorePage("db"); // Any change brings the store the whole list.
  return () => store.livePage("row")!.props;
};

test("a cell shows its new value at once, keeps it over older lists, and is the same text once saved", async () => {
  const props = await withRow();
  const saved = [store.setCell("row", "n", 2), store.setCell("row", "n", 3)];
  const shown = [props()];
  const stop = store.subscribe(() => shown.push(props()));
  await Promise.all(saved);
  stop();
  expect(shown.length).toBeGreaterThan(2); // Each answer came by, and the first did not bring 2 back.
  expect(new Set(shown)).toEqual(new Set([writeProps({ n: 3 })]));
  expect(props()).toBe(pages.at(-1)!.props);
  const emptied = store.setCell("row", "n", null);
  expect(props()).toBe(writeProps({}));
  await emptied;
  expect(props()).toBe(pages.at(-1)!.props);
});

test("a cell that cannot be saved goes back to what is on disk, and says so", async () => {
  const props = await withRow();
  fail.setCell = "disk full";
  const saved = store.setCell("row", "n", 2);
  expect(props()).toBe(writeProps({ n: 2 }));
  await saved;
  expect(props()).toBe(writeProps({ n: 1 }));
  expect(store.getState().toast).toMatchObject({ text: "disk full" });
});

test("the latest value of a cell counts the one that is still being saved, also when it is not shown yet", async () => {
  await withRow(true);
  const n: Column = { id: "n", name: "N", type: "number" };
  const saved = store.setCell("row", "n", 2);
  expect(store.latestCell("row", n)).toBe(2);
  await saved;
  fail.setCell = "disk full";
  const failed = store.setCell("row", "n", 3);
  expect(store.latestCell("row", n)).toBe(3);
  await failed;
  expect(store.latestCell("row", n)).toBe(2);
});

test("a text cell, and any cell of a sorted database, shows once it is saved", async () => {
  let props = await withRow();
  const text = store.setCell("row", "t", "new");
  expect(props()).toBe(writeProps({ n: 1 }));
  await text;
  expect(props()).toBe(writeProps({ n: 1, t: "new" }));

  pages = [page("a")];
  props = await withRow(true);
  const sorted = store.setCell("row", "n", 2);
  expect(props()).toBe(writeProps({ n: 1 }));
  await sorted;
  expect(props()).toBe(writeProps({ n: 2 }));
});

/** Closing takes the focus from a field, which saves its cell. */
const leaving = (save: () => void) => {
  const blur = () => (Object.assign(document, { activeElement: body }), save());
  Object.assign(document, { activeElement: { matches: () => true, blur } });
};

test("a cell that cannot be saved while closing is told to the app, once, and does not hold the others", async () => {
  const props = await withRow();
  fail.setCell = "disk full";
  leaving(() => (void store.setCell("row", "n", 2), void store.setCell("row", "t", "kept")));
  close.resolve();
  await until(() => log.length === 3);
  expect(log).toEqual(["seen", "cell /notes t", "flushed disk full"]);
  expect(props()).toBe(writeProps({ n: 1, t: "kept" }));

  log = [];
  void store.setCell("row", "n", 2); // Its own turn comes before that of closing.
  close.resolve();
  await until(() => log.length === 2);
  expect(log).toEqual(["seen", "flushed disk full"]);

  log = [];
  close.resolve();
  await until(() => log.length === 2);
  expect(log).toEqual(["seen", "flushed null"]);
});

test("a cell never lands in the notebook that is opened next", async () => {
  await withRow();
  fail.setCell = "disk full";
  leaving(() => void store.setCell("row", "n", 2));
  const switched = store.changeFolder();
  await until(() => log.length === 1);
  const late = store.setCell("row", "t", "late"); // While the folder is being chosen.
  await Promise.all([switched, late]);
  expect(store.getState().folder).toBe("/copy");
  expect(log).toEqual(["choose disk full", "cell /notes t"]); // Which the engine refuses: that notebook is closed.
});

test("what was asked for in one notebook does not happen in the next, whose copies have the same ids", async () => {
  await withRow();
  void store.setCell("row", "n", 2);
  const switched = store.changeFolder(); // Waits for the cell.
  const asked = [store.trashPage("b"), store.deleteForever("b"), store.changePage("b", { icon: "sun" }), store.movePage("b", "a", null), store.newPage(), store.openPage("b")];
  const database = store.newDatabase();
  expect(store.getState().folder).toBe("/notes");
  await Promise.all([switched, ...asked]);
  expect([store.getState().folder, await database]).toEqual(["/copy", null]);
  expect(pages.find((each) => each.id === "b")).toEqual(page("b"));
  expect(store.getState().toast).toMatchObject({ text: "Your last change was not made, as another project was opened first." });
  await store.trashPage("b"); // Asked for here, it does.
  expect(pages.find((each) => each.id === "b")!.deletedAt).toBe(1);
});

test("changing the notebook takes away an Undo, but not the reason why a save failed", async () => {
  await withRow();
  await store.trashPage("b");
  expect(store.getState().toast?.undo).toBeDefined();
  await store.changeFolder();
  expect(store.getState().toast).toBeNull();
  fail.setCell = "disk full";
  await store.setCell("row", "n", 2);
  await store.changeFolder();
  expect(store.getState().toast).toMatchObject({ text: "disk full" });
});

test("closing is answered also when another notebook was opened while it waited", async () => {
  const switched = store.changeFolder();
  close.resolve();
  await switched;
  await until(() => log.includes("flushed null"));
  expect(store.getState().folder).toBe("/copy");
});

/**
 * Customers a and b, and jobs j1 and j2 with a number `n` and links in `cust`. The jobs are sorted and filtered,
 * which must not keep a link from showing at once. Gives both sides of the link, and a job's values.
 */
const withLinks = async (links: Record<string, unknown> = {}) => {
  const schema = newSchema();
  const link: Column = { id: "cust", name: "Customer", type: "relation", target: "customers", back: "Jobs" };
  const table = { ...schema.tabs.table, sort: { column: "cust", desc: false }, filter: { n: [true] } };
  const jobs = { columns: [...schema.columns, link, { id: "n", name: "N", type: "number" } as const], tabs: { ...schema.tabs, table } };
  const row = (id: string, parent: string, values = {}) => ({ ...page(id), parent, props: writeProps(values) });
  pages = [
    page("a"), { ...page("customers"), schema: writeSchema(schema) }, { ...page("jobs"), schema: writeSchema(jobs) },
    row("asha", "customers"), row("bilal", "customers"), row("j1", "jobs", links), row("j2", "jobs"),
  ];
  await store.restorePage("jobs");
  const main = columnOf(pages, "jobs", "cust")!;
  const other = columnOf(pages, "customers", "cust")!;
  return { main, other, props: (id = "j1") => store.livePage(id)!.props, stored: (id = "j1") => pages.find((each) => each.id === id)!.props };
};

test("a link made from either side shows at once and is stored the same, on the main side only", async () => {
  const { main, other, props, stored } = await withLinks({ n: 1 });
  const want = writeProps({ n: 1, cust: ["asha"] });
  const saved = store.setLink("j1", main, "asha", true);
  expect(props()).toBe(want);
  await saved;
  expect([props(), stored()]).toEqual([want, want]);
  await store.setLink("j1", main, "asha", false);
  expect(stored()).toBe(writeProps({ n: 1 }));
  const back = store.setLink("asha", other, "j1", true);
  expect(props()).toBe(want);
  await back;
  expect([props(), stored(), stored("asha")]).toEqual([want, want, writeProps({})]);
  expect(log).toEqual(["link /notes j1 asha on", "link /notes j1 asha off", "link /notes j1 asha on"]);
});

test("quick changes of links and cells, from both sides, are saved in their order and never seen going back", async () => {
  const { main, other, props, stored } = await withLinks();
  const seen: unknown[] = [];
  const saved = [
    store.setLink("j1", main, "asha", true),
    store.setLink("j1", main, "asha", false),
    store.setCell("j1", "t", "kept"),
    store.setLink("j1", main, "asha", true),
    store.setLink("bilal", other, "j1", true),
    store.setLink("bilal", other, "j2", true),
  ];
  const stop = store.subscribe(() => seen.push(readProps(props()).cust));
  await Promise.all(saved);
  stop();
  expect(new Set(seen.map(String))).toEqual(new Set(["asha,bilal"]));
  expect(readProps(stored())).toEqual({ t: "kept", cust: ["asha", "bilal"] });
  expect([props(), props("j2")]).toEqual([stored(), writeProps({ cust: ["bilal"] })]);
  expect(log.filter((each) => each.includes("j1 asha"))).toEqual(["on", "off", "on"].map((way) => `link /notes j1 asha ${way}`));

  await Promise.all([store.setLink("j1", main, "asha", false), store.setCell("j1", "n", 5)]);
  expect(readProps(stored())).toEqual({ t: "kept", cust: ["bilal"], n: 5 });
});

test("a link that cannot be saved goes back, says so, and does not take the others along", async () => {
  const { main, props, stored } = await withLinks({ cust: ["gone"] });
  fail.setLink = "asha";
  const saved = [store.setLink("j1", main, "asha", true), store.setLink("j1", main, "bilal", true)];
  expect(readProps(props()).cust).toEqual(["gone", "asha", "bilal"]);
  await Promise.all(saved);
  expect(readProps(stored()).cust).toEqual(["gone", "bilal"]); // An id that shows nowhere stays.
  expect(props()).toBe(stored());
  expect(store.getState().toast).toMatchObject({ text: "no link" });
});

test("a link that cannot be saved is told when closing and when changing the notebook, and none is made meanwhile", async () => {
  const { main, props } = await withLinks();
  fail.setLink = "asha";
  void store.setLink("j1", main, "asha", true);
  close.resolve();
  await until(() => log.length === 2);
  expect(log).toEqual(["seen", "flushed no link"]);
  log = [];
  void store.setLink("j1", main, "asha", true);
  const switched = store.changeFolder();
  await until(() => log.length === 1);
  expect(store.getState().locked).toBe("all");
  await store.setLink("j1", main, "bilal", true);
  expect(props()).toBe(writeProps({}));
  await switched;
  expect(log).toEqual(["choose no link"]);
});

test("links that cannot be read show nothing early and stay as they are", async () => {
  const { main, props, stored } = await withLinks({ cust: "asha" });
  for (const text of [stored()!, "{odd"]) {
    pages = pages.map((each) => (each.id === "j1" ? { ...each, props: text } : each));
    await store.restorePage("jobs");
    store.set({ toast: null });
    const saved = store.setLink("j1", main, "bilal", true);
    expect(props()).toBe(text);
    await saved;
    expect([props(), stored()]).toEqual([text, text]);
    expect(store.getState().toast).toMatchObject({ text: "no link" });
  }
});

test("hiding the other side of a link says where to show it again, and Undo gives back the name it had", async () => {
  const { other } = await withLinks();
  const back = () => (readSchema(store.livePage("jobs")!.schema) as ReturnType<typeof newSchema>).columns.find((column) => column.id === "cust")!.back;
  await store.editSchema("jobs", (now) => ({ ...now, columns: now.columns.map((column) => (column.id === "cust" ? { ...column, back: "Orders" } : column)) }));
  await store.hideSide(other);
  expect(back()).toBeNull();
  expect(store.getState().toast).toMatchObject({ text: "Hid Orders. To see it again, choose “Show in customers” in the menu of the column Customer in jobs." });
  const undo = store.getState().toast!.undo!;
  undo();
  await until(() => back() !== null);
  expect([back(), store.getState().toast]).toEqual(["Orders", null]);
  // Shown and renamed since: a late Undo leaves that name.
  await store.editSchema("jobs", (now) => ({ ...now, columns: now.columns.map((column) => (column.id === "cust" ? { ...column, back: "Newer" } : column)) }));
  undo();
  await store.restorePage("jobs");
  expect(back()).toBe("Newer");
  // A failed save hides nothing and offers no Undo.
  fail.setSchema = "disk full";
  await store.hideSide(other);
  expect([back(), store.getState().toast!.text, store.getState().toast!.undo]).toEqual(["Newer", "disk full", undefined]);
  // Nor does an Undo go along into the notebook opened next.
  fail.setSchema = "";
  await store.hideSide(other);
  expect(store.getState().toast!.undo).toBeFunction();
  await store.changeFolder();
  expect(store.getState().toast).toBeNull();
});

test("a theme is saved once when its panel closes, before another notebook opens, or on quitting, which hears when that fails", async () => {
  const tried = (strength: number) => store.tryTheme({ look: { ...PLAIN, strength } });
  saves = 0;
  for (const strength of [10, 20, 30]) tried(strength);
  await store.changeSettings({ sidebarWidth: 300 });
  expect([saves, onDisk.sidebarWidth]).toEqual([0, 300]); // Not at every move, nor with the settings of the whole app.
  await store.changeSettings({ panelWidth: 340 });
  await store.changeSettings({ sidebarWidth: 260 });
  expect(onDisk).toEqual({ ...settings, panelWidth: 340 });
  await store.changeSettings({ panelWidth: null });
  expect(onDisk).toEqual(settings); // Without the key: undefined cannot be sent.
  expect(onDisk).not.toHaveProperty("panelWidth");
  await store.keepTheme();
  await store.keepTheme();
  expect([saves, themeOnDisk.look.strength]).toEqual([1, 30]);

  tried(50);
  const saving = store.keepTheme();
  tried(60); // While the one before is being saved.
  await saving;
  await store.keepTheme();
  expect(themeOnDisk.look.strength).toBe(60);

  log = [];
  tried(65);
  await store.changeFolder();
  expect(log).toEqual(["theme /notes", "choose null"]); // In its own notebook, and not taken along.
  await store.keepTheme();
  expect([store.getState().theme.look.strength, log.length]).toEqual([0, 2]);

  log = [];
  tried(70);
  fail.saveTheme = true;
  close.resolve();
  await until(() => log.length === 2);
  expect(log).toEqual(["seen", "flushed disk full"]);
  await Bun.sleep(20);
  fail.saveTheme = false;
  log = [];
  close.resolve(); // The user kept editing, and quits again.
  await until(() => log.length === 3);
  expect([log, themeOnDisk.look.strength]).toEqual([["seen", "theme /copy", "flushed null"], 70]);
});

/** Types a title in the open page, whose editor is this one. */
const typeTitle = (title: string) => {
  store.setEditor({ read: () => ({ type: "doc" }), lock: async () => {}, unlock() {}, focus() {}, undo() {}, redo() {} });
  store.setOpenTitle(title);
};

test("switching saves the text, a rename and the theme in the old project first, and opens the last page of the new one", async () => {
  typeTitle("typed");
  store.setRenameEnd(() => (store.setRenameEnd(null), store.renamePage("b", "renamed")));
  store.tryTheme({ accent: "blue" });
  await store.goToProject("/two");
  expect(log).toEqual(["renamed b renamed", "saved /notes a typed", "theme /notes", "switch /two null"]);
  expect(store.getState()).toMatchObject({ folder: "/two", open: { id: "b" }, locked: false, notice: null, theme: { accent: "graphite" } });
  await Bun.sleep(600); // No save of the old page comes after it.
  expect(log.length).toBe(4);
});

test("a switch that fails leaves the project open with its text, and the engine hears what could not be saved", async () => {
  typeTitle("typed");
  fail.savePage = "disk full";
  fail.switchProject = "Project not found";
  await store.goToProject("/two");
  expect(log).toEqual(["switch /two disk full"]);
  expect(store.getState()).toMatchObject({ folder: "/notes", open: { id: "a", title: "typed" }, locked: false, notice: "Project not found", status: { error: "disk full" } });
  fail.savePage = "";
  await store.retrySave();
  expect(log.at(-1)).toBe("saved /notes a typed");
});

test("a rename or a cell from a field that ends after the switch never lands in the next project, and is told", async () => {
  // The pages of the next project have the same ids, as in a copy.
  const switched = store.goToProject("/two");
  await until(() => log.length === 1);
  expect(store.getState().locked).toBe("all");
  store.renamePage("b", "during"); // Its turn comes after the switch.
  await switched;
  await until(() => store.getState().toast !== null);
  expect(store.getState().toast!.text).toBe("The new name during was not saved. /notes is not open");

  store.set({ toast: null });
  store.renamePage("a", "after", "/notes"); // From a field of the old project.
  expect(store.livePage("a")!.title).toBe("a");
  await until(() => store.getState().toast !== null);
  expect(store.getState().toast!.text).toBe("The new name after was not saved. /notes is not open");
  expect([pages.map((each) => each.title), store.getState().renaming]).toEqual([["a", "b", "odd"], "saved"]);

  log = [];
  await store.setCell("b", "n", 1, "/notes");
  expect(log).toEqual(["cell /notes n"]); // Which the engine refuses, see above.
  expect(store.livePage("b")!.props ?? null).toBeNull(); // Nor does what the old project answers show here.
});

test("a rename the user gave up on when asked is not tried again in the next project", async () => {
  fail.updatePage = true;
  store.renamePage("b", "given up");
  await store.goToProject("/two");
  expect(log).toEqual(["switch /two disk full"]);
  fail.updatePage = false;
  await Bun.sleep(1100); // Longer than the pause between tries.
  expect(log.length).toBe(1);
});

test("what a field saves when a project is asked for is saved in the old one, before the switch", async () => {
  leaving(() => void store.renamePage("b", "typed"));
  await store.goToProject("/two");
  expect(log).toEqual(["renamed b typed", "switch /two null"]);
});

test("nothing can be typed during a switch, and again when it fails; the open project calls back one on its way", async () => {
  fail.switchProject = "Project not found";
  const failed = store.goToProject("/two");
  await until(() => log.length === 1);
  expect(store.getState().locked).toBe("all");
  await failed;
  expect(store.getState()).toMatchObject({ folder: "/notes", locked: false });
  fail.switchProject = "";
  log = [];
  await Promise.all([store.goToProject("/two"), store.goToProject("/notes")]);
  expect([store.getState().folder, store.getState().locked, log]).toEqual(["/notes", false, []]);
  const away = store.goToProject("/two");
  await until(() => log.length === 1); // Too late to stop, so it comes back.
  await Promise.all([away, store.goToProject("/notes")]);
  expect(store.getState().folder).toBe("/notes");
});

test("the colours are saved also when the text cannot be, and the engine hears of the text", async () => {
  typeTitle("typed");
  store.tryTheme({ accent: "blue" });
  fail.savePage = "no room";
  await store.goToProject("/two");
  expect(log).toEqual(["theme /notes", "switch /two no room"]);

  typeTitle("typed");
  log = [];
  store.tryTheme({ accent: "blue" });
  close.resolve();
  await until(() => log.length === 3);
  expect(log).toEqual(["seen", "theme /two", "flushed no room"]);
  fail.savePage = "";
  await store.retrySave();
});

test("a page moved into closed folders shows there, and the lists open from the menu with no project open", async () => {
  const folder = (id: string, parent: string | null): Page => ({ ...page(id), parent, kind: "folder" });
  pages = [page("a"), page("b"), folder("outer", null), folder("inner", "outer")];
  store.set({ pages, expanded: new Set() });
  await store.movePage("b", "inner", null);
  expect([...store.getState().expanded].sort()).toEqual(["inner", "outer"]);

  store.set({ folder: null });
  store.runCommand("new-project");
  expect(store.getState().dialog).toBe("new-project");
  store.runCommand("all-projects");
  expect(store.getState().dialog).toBe("projects");
  store.runCommand("search");
  expect(store.getState().dialog).toBe("projects");
});

test("of several projects asked for quickly the last one is open in the end, also when that is the first again", async () => {
  await Promise.all(["/two", "/three", "/four"].map((folder) => store.goToProject(folder)));
  expect([store.getState().folder, log]).toEqual(["/four", ["switch /four null"]]);
  log = [];
  const away = store.goToProject("/two");
  await until(() => log.length === 1); // On its way.
  await Promise.all([away, store.goToProject("/three"), store.goToProject("/four")]);
  expect([store.getState().folder, log]).toEqual(["/four", ["switch /two null", "switch /four null"]]);
  await Promise.all([store.goToProject("/two"), store.goToProject("/four")]);
  expect(store.getState()).toMatchObject({ folder: "/four", locked: false });
});

test("a page that cannot be read does not keep its project from opening", async () => {
  fail.openPage = "b";
  await store.goToProject("/two");
  expect(store.getState()).toMatchObject({ folder: "/two", open: null, locked: false, notice: "cannot read it" });
});

test("a folder never opens as a page: the first page in it does, at any depth, or none", async () => {
  const folder = (id: string, parent: string | null = null): Page => ({ ...page(id), parent, position: -1, kind: "folder" });
  pages = [folder("top"), folder("empty", "top"), { ...folder("full", "top"), position: 0 }, { ...page("deep"), parent: "full" }, page("last")];
  await store.goToProject("/two"); // Its last page is gone.
  expect(store.getState().open!.id).toBe("deep");
  expect([...store.getState().expanded].sort()).toEqual(["full", "top"]);

  await store.trashPage("deep"); // Nothing else in its folder.
  expect(store.getState().open!.id).toBe("last");
  await store.trashPage("last");
  expect(store.getState()).toMatchObject({ open: null, locked: false });
  await store.trashPage("top");
  await store.restorePage("top");
  expect(store.getState()).toMatchObject({ open: null, toast: null });
  pages = pages.map((each) => ({ ...each, deletedAt: null }));
  await store.restorePage("top");
  expect(store.getState().open!.id).toBe("deep");
});

test("History stays on from row to row and in a full page, and ends when no row is open", async () => {
  await withLinks();
  const view = () => store.getState().rowView;
  await store.openRow("j1");
  expect(view()).toBe("details");
  store.set({ rowView: "history" });
  await store.openRow("j2");
  await store.openRow("asha", "title"); // By the keyboard, of another database.
  await store.openPage("asha"); // In full.
  expect(view()).toBe("history");
  await store.openPage("customers"); // Close.
  await store.openRow("j1");
  expect(view()).toBe("details");

  store.set({ rowView: "history" });
  await store.openPage("a");
  expect(view()).toBe("details");
  await store.openRow("j1");
  store.set({ rowView: "history" });
  await store.openRow((await store.newRow("jobs"))!, "title"); // To type its name.
  expect(view()).toBe("details");
  store.set({ rowView: "history" });
  await store.changeFolder();
  expect(view()).toBe("details");
});

test("Undo from the menu and a focus meant for the text leave an editor alone that the history hides", async () => {
  await withLinks();
  await store.openRow("j1");
  const did: string[] = [];
  const tab = { focus: () => void did.push("tab") };
  Object.assign(document, { getElementById: () => tab });
  const frames: (() => void)[] = [];
  Object.assign(globalThis, { requestAnimationFrame: (run: () => void) => frames.push(run) });
  Object.assign(body, { closest: () => null });
  Object.assign(globalThis, { HTMLInputElement: class {}, HTMLTextAreaElement: class {} });
  store.setEditor({ read: () => ({}), lock: async () => {}, unlock() {}, focus: (at) => void did.push(at), undo: () => void did.push("undo"), redo() {} });
  store.runCommand("undo");
  store.set({ rowView: "history" });
  store.runCommand("undo");
  await store.openRow("j1", "title");
  frames.forEach((run) => run());
  expect(did).toEqual(["undo", "tab"]);
  store.setEditor(null);
  Object.assign(globalThis, { requestAnimationFrame() {} });
  for (const name of ["HTMLInputElement", "HTMLTextAreaElement"]) Reflect.deleteProperty(globalThis, name);
});

const titleChange = (id: number): Change => ({ id, time: 0, kind: "title", restored: false, column: null, was: "before", now: "after", restorable: true });

test("a restored title shows in the open row at once, is not an edit, and later saves keep it", async () => {
  await withLinks();
  await store.openRow("j1");
  store.setEditor({ read: () => ({}), lock: async () => {}, unlock() {}, focus() {}, undo() {}, redo() {} });
  store.setOpenTitle("typed");
  const pressed = store.restoreChange(titleChange(1)); // The typed title is saved first, so it is in the history.
  expect(await store.restoreChange(titleChange(1))).toBe(false); // Pressed twice.
  expect(await pressed).toBe(true);
  expect(log).toEqual(["saved /notes j1 typed", "restored /notes j1 1"]);
  expect([store.getState().open!.title, titleIn("j1"), store.getState().status]).toEqual(["before", "before", "saved"]);
  await store.setCell("j1", "n", 1); // Any list that comes by keeps it.
  expect(titleIn("j1")).toBe("before");
  store.bodyEdited();
  await store.retrySave();
  expect(log.at(-1)).toBe("saved /notes j1 before");

  // One typed while the engine answers is newer.
  const again = store.restoreChange(titleChange(2));
  await Bun.sleep(2);
  store.setOpenTitle("newer");
  await again;
  expect([store.getState().open!.title, titleIn("j1")]).toEqual(["newer", "newer"]);
  await store.retrySave();

  expect(await store.restoreChange(titleChange(-1))).toBe(false);
  expect(store.getState().toast).toMatchObject({ text: "the row already has this name" });
  expect(store.getState().open!.title).toBe("newer");
  store.setEditor(null);
});

test("a restored title takes the place of a rename that is still waiting, but not of one made later", async () => {
  await withLinks();
  const waiting = async (title: string) => {
    fail.updatePage = true;
    await store.openPage("customers");
    store.renamePage("j1", title);
    await until(() => typeof store.getState().renaming === "object");
    await store.openRow("j1");
    fail.updatePage = false;
  };
  const onDiskTitle = () => pages.find((each) => each.id === "j1")!.title;
  await waiting("failed");
  expect(store.getState().open!.title).toBe("failed");
  expect(await store.restoreChange(titleChange(1))).toBe(true);
  expect([store.getState().open!.title, titleIn("j1"), store.getState().renaming]).toEqual(["before", "before", "saved"]);
  await Bun.sleep(1100); // The next try of the rename.
  await store.openPage("customers");
  expect([titleIn("j1"), onDiskTitle()]).toEqual(["before", "before"]);

  // Typed after Restore was pressed, before the text was saved.
  await store.openRow("j1");
  store.setEditor({ read: () => ({}), lock: async () => {}, unlock() {}, focus() {}, undo() {}, redo() {} });
  const pressed = store.restoreChange(titleChange(2));
  store.setOpenTitle("newer");
  await pressed;
  await store.retrySave();
  expect([store.getState().open!.title, onDiskTitle()]).toEqual(["newer", "newer"]);
  store.setEditor(null);

  // A row whose text cannot be read has no saver: its renames go the other way.
  pages = [...pages, { ...page("odd"), parent: "jobs", props: writeProps({}) }];
  await store.restorePage("jobs");
  await store.openRow("odd");
  store.renamePage("odd", "first"); // Its turn comes before the restore, and saves the newest one already.
  expect(store.getState().open).toMatchObject({ id: "odd", doc: null });
  const again = store.restoreChange(titleChange(3));
  store.renamePage("odd", "newest");
  await again;
  await until(() => store.getState().renaming === "saved");
  expect([titleIn("odd"), pages.find((each) => each.id === "odd")!.title]).toEqual(["newest", "newest"]);
});

test("nothing is restored while the page is being left", async () => {
  await withLinks();
  await store.openRow("j1");
  store.set({ locked: true });
  expect(await store.restoreChange(titleChange(1))).toBe(false);
  store.set({ locked: false });
  expect(log).toEqual([]);
  const pressed = store.restoreChange(titleChange(1));
  expect(store.getState().restoring).toBe(true);
  expect(await pressed).toBe(true);
  expect(store.getState().restoring).toBe(false);
});

test("a history that answers after another row was opened, or after a newer answer, is dropped", async () => {
  await withLinks();
  await store.openRow("j1");
  const late = Promise.withResolvers<readonly Change[]>();
  history = async (id) => (id === "j1" ? late.promise : [titleChange(2)]);
  const first = store.loadHistory();
  await store.openRow("j2");
  await store.loadHistory();
  late.resolve([titleChange(1)]);
  await first;
  expect(store.getState().history).toEqual({ id: "j2", changes: [titleChange(2)], problem: null });

  const older = Promise.withResolvers<readonly Change[]>();
  history = () => older.promise;
  const slow = store.loadHistory();
  history = async () => {
    throw new Error("disk error");
  };
  await Bun.sleep(1);
  await store.loadHistory();
  older.resolve([]);
  await slow;
  expect(store.getState().history).toEqual({ id: "j2", changes: [titleChange(2)], problem: "disk error" }); // What was read stays.
  await store.openRow("j1");
  await store.loadHistory();
  expect(store.getState().history).toEqual({ id: "j1", changes: null, problem: "disk error" }); // But not for another row.
  await store.changeFolder();
  expect(store.getState().history).toBeNull();
});

test("a history that answers after another project was opened never shows there, nor after coming back", async () => {
  await withLinks(); // The next project has the same ids, as in a copy.
  await store.openRow("j1");
  const late = Promise.withResolvers<readonly Change[]>();
  history = () => late.promise;
  store.set({ rowView: "history" });
  const asked = store.loadHistory();
  await store.goToProject("/two");
  expect(store.getState()).toMatchObject({ folder: "/two", rowView: "details", history: null });
  await store.openRow("j1");
  await store.goToProject("/notes");
  await store.openRow("j1");
  late.resolve([titleChange(1)]);
  await asked;
  expect(store.getState().history).toBeNull();
});

test("a change is restored only in the project it was asked for in, and none while the project changes", async () => {
  await withLinks();
  await store.openRow("j1");
  const switched = store.goToProject("/two");
  const early = store.restoreChange(titleChange(1)); // Pressed before the switch began to save.
  await until(() => store.getState().locked === "all");
  store.set({ restoring: false }); // So that only the lock holds it.
  expect(await store.restoreChange(titleChange(2))).toBe(false);
  await switched;
  expect(await early).toBe(false);
  expect(store.getState()).toMatchObject({ folder: "/two", restoring: false });
  expect(store.getState().toast!.text).toBe("Your last change was not made, as another project was opened first.");
  expect(log.filter((each) => each.startsWith("restored"))).toEqual([]);
  await store.openRow("j1");
  expect(await store.restoreChange(titleChange(3))).toBe(true);
  expect(log.at(-1)).toBe("restored /two j1 3");
});

test("a project that cannot be opened is looked at again, and the rest of the list stays as it is here", async () => {
  const at = (folder: string, found: boolean, name = folder): Project => ({ folder, name, icon: "book", found });
  store.set({ projects: [at("/notes", true, "newer"), at("/gone", true)] });
  projects = [at("/notes", true, "older"), at("/gone", false), at("/removed", true)];
  fail.switchProject = "Project not found";
  await store.goToProject("/gone");
  await until(() => !store.getState().projects[1]!.found);
  expect(store.getState().projects).toEqual([at("/notes", true, "newer"), at("/gone", false)]);
});

test("projects whose names look the same say where they are, and signs a script needs are kept", async () => {
  const { hasTwin } = await import("./Projects.tsx");
  const twins = (one: string, two: string) => {
    const both = [one, two].map((name, i): Project => ({ folder: `/${i}`, name, icon: "book", found: true }));
    return hasTwin(both, both[0]!);
  };
  for (const [one, two] of [["Work", "Work"], ["Work", "Wo\u200brk"], ["Work", "Work\u2060"], ["Work", "W\u00adork"], ["Work", "\ufeffWork"], ["Caf\u00e9", "Cafe\u0301"], ["a b", "a\u00a0b"], ["क्‍ष", "क्ष"]] as const)
    expect([one, two, twins(one, two)]).toEqual([one, two, true]);
  for (const [one, two] of [["Work", "Works"], ["काम", "कम"], ["😀", "😁"]] as const) expect(twins(one, two)).toBe(false);
  expect(projectName("क्‍ष 👩‍🌾")).toBe("क्‍ष 👩‍🌾");
});

test("the places to move to are found also in a tree of thousands of levels", async () => {
  const { inOrder } = await import("./MoveDialog.tsx");
  const tree = Array.from({ length: 20_000 }, (_, i) => ({ ...page(`${i}`), parent: i === 0 ? null : `${i - 1}` }));
  tree.push({ ...page("last"), position: 1 }, { ...page("first"), parent: "0", position: -1 });
  const order = inOrder(tree).map((each) => each.id);
  expect([order.length, ...order.slice(0, 3), order.at(-1)]).toEqual([20_002, "0", "first", "1", "last"]);
});
