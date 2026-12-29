import { afterAll, beforeEach, expect, mock, spyOn, test } from "bun:test";
import type { Cell, Column, Page, Settings, Workspace } from "../api.ts";
import { columnOf } from "../links.ts";
import { newSchema, readProps, readSchema, withCell, withLink, writeProps, writeSchema } from "../pages.ts";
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
  id, title, parent: null, position: 0, icon: "doc", cover: null, favorite: false, createdAt: 0, updatedAt: 0, deletedAt: null,
});
let pages: Page[] = [];
let log: string[] = [];
const fail = { setCell: "", setLink: "", setSchema: "", updatePage: false, openPage: "", nextCommand: 0, flushed: 0, saveSettings: false };
let onDisk: Settings;
let saves = 0;
let close = Promise.withResolvers<void>();
let command = Promise.withResolvers<string>();
const settings = { look: PLAIN, accent: "graphite", theme: "system", sidebarWidth: 260, sidebarOpen: true, lastPage: null } as const;

const engine = {
  load: async (): Promise<Workspace> => ({ folder: "/notes", pages, settings, notice: null }),
  openPage: async ({ id }: { id: string }) => {
    if (fail.openPage === id) throw new Error("cannot read it");
    return id === "odd" ? "{}" : EMPTY_DOC;
  },
  updatePage: async ({ id, title }: { id: string; title: string }) => {
    await Bun.sleep(5);
    if (fail.updatePage) throw new Error("disk full");
    log.push(`renamed ${id} ${title}`);
    return (pages = pages.map((each) => (each.id === id ? { ...each, title } : each)));
  },
  trashPage: async ({ id }: { id: string }) => (pages = pages.map((each) => (each.id === id ? { ...each, deletedAt: 1 } : each))),
  restorePage: async ({ id }: { id: string }) => (pages = pages.map((each) => (each.id === id ? { ...each, deletedAt: null } : each))),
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
  chooseFolder: async ({ unsaved }: { unsaved: string | null }): Promise<Workspace> => {
    log.push(`choose ${unsaved}`);
    await Bun.sleep(20);
    return { folder: "/copy", pages, settings, notice: null };
  },
  saveSettings: async (next: Settings) => {
    await Bun.sleep(5);
    if (fail.saveSettings) throw new Error("disk full");
    onDisk = next;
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
  Object.assign(fail, { setCell: "", setLink: "", setSchema: "", updatePage: false, openPage: "", nextCommand: 0, flushed: 0, saveSettings: false });
  if (!started) {
    started = true;
    store.start();
    await until(() => store.getState().open?.id === "a");
  }
  store.set({ folder: "/notes", pages, toast: null, dialog: null });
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
  expect(store.getState().toast).toBeNull();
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
  expect(store.getState().locked).toBe(true);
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

test("a theme is saved once when its panel closes, with any other setting, or on quitting, which hears when that fails", async () => {
  await store.changeSettings({ lastPage: "a" });
  const tried = (strength: number) => store.tryTheme({ look: { ...PLAIN, strength } });
  saves = 0;
  for (const strength of [10, 20, 30]) tried(strength);
  await Bun.sleep(10);
  expect(saves).toBe(0); // Not at every move.
  await store.keepTheme();
  await store.keepTheme();
  expect([saves, onDisk.look.strength]).toEqual([1, 30]);

  tried(40);
  await store.changeSettings({ sidebarWidth: 300 });
  await store.keepTheme();
  expect([saves, onDisk.look.strength, onDisk.sidebarWidth]).toEqual([2, 40, 300]);

  tried(50);
  const saving = store.changeSettings({ sidebarWidth: 310 });
  tried(60); // While the one before is being saved.
  await saving;
  await store.keepTheme();
  expect(onDisk.look.strength).toBe(60);

  log = [];
  tried(70);
  fail.saveSettings = true;
  close.resolve();
  await until(() => log.length === 2);
  expect(log).toEqual(["seen", "flushed disk full"]);
  await Bun.sleep(20);
  fail.saveSettings = false;
  log = [];
  close.resolve(); // The user kept editing, and quits again.
  await until(() => log.length === 2);
  expect([log, onDisk.look.strength]).toEqual([["seen", "flushed null"], 70]);
});
