import { afterAll, beforeEach, expect, mock, spyOn, test } from "bun:test";
import type { Page, Workspace } from "../api.ts";
import { newSchema, readSchema, writeProps, writeSchema } from "../pages.ts";
import { EMPTY_DOC } from "../text.ts";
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
const fail = { setSchema: "", updatePage: false, openPage: "", nextCommand: 0, flushed: 0 };
let close = Promise.withResolvers<void>();
let command = Promise.withResolvers<string>();
const settings = { look: "teal", theme: "system", sidebarWidth: 260, sidebarOpen: true, lastPage: null } as const;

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
  saveSettings: async () => {},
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
  Object.assign(fail, { setSchema: "", updatePage: false, openPage: "", nextCommand: 0, flushed: 0 });
  if (!started) {
    started = true;
    store.start();
    await until(() => store.getState().open?.id === "a");
  }
  store.set({ pages, toast: null, dialog: null });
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
