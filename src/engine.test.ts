import { expect, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, promises, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Layer, type Scope } from "effect";
import { type RpcClient, RpcServer } from "effect/rpc";
import { Api, type DatabaseSchema, type Page, clientProtocol, makeBridge, makeClient, serverProtocol } from "./api.ts";
import { type Host, handlers } from "./engine.ts";
import { ancestorsOf, childrenOf, insideOf, isAlive, pageById, readSchema } from "./pages.ts";
import { EMPTY_DOC, findIn } from "./text.ts";
import { PLAIN } from "./theme.ts";

type Client = RpcClient.FromGroup<typeof Api, any>;

/** Two bridge ends joined in memory. Messages cross as JSON text, like on the real bridge. */
const joinedBridges = () => {
  const deliver: Record<string, (message: unknown) => void> = {};
  const end = (own: string, other: string) => ({
    send: (message: unknown) => {
      const text = JSON.stringify(message);
      queueMicrotask(() => deliver[other]!(JSON.parse(text)));
    },
    registerHandler: (handler: (message: unknown) => void) => void (deliver[own] = handler),
  });
  const main = makeBridge();
  main.rpc.setTransport(end("main", "ui"));
  /** Like a page load: the new page replaces the old one, which never says goodbye. */
  const loadPage = () => {
    const ui = makeBridge();
    ui.rpc.setTransport(end("ui", "main"));
    return ui;
  };
  return { main, loadPage };
};

const clientOn = (bridge: ReturnType<typeof makeBridge>) =>
  Effect.flatMap(Layer.build(clientProtocol(bridge)), (protocol) => Effect.provide(makeClient, protocol));

// Windows does not let anyone move or delete a file that is open, so these cannot happen there.
const testMovable = test.skipIf(process.platform === "win32");

const temp = () => mkdtempSync(join(tmpdir(), "daftar-test-"));

/** Runs one app session: engine and client start, `use` runs, everything closes. */
const session = <A, E>(
  root: string,
  pick: string | null,
  use: (client: Client, loadPage: () => ReturnType<typeof makeBridge>) => Effect.Effect<A, E, Scope.Scope>,
  host: Partial<Host> = {},
) => {
  const { main, loadPage } = joinedBridges();
  const server = RpcServer.layer(Api).pipe(
    Layer.provide(
      handlers({
        settingsFile: join(root, "support", "settings.json"),
        pickFolder: async () => pick,
        confirmDiscard: async () => true,
        openExternal: () => true,
        setTitle: () => {},
        setBackdrop: () => false,
        nextCommand: Effect.never,
        closeRequested: () => Bun.sleep(20),
        closeSeen: () => {},
        flushed: async () => {},
        ...host,
      }),
    ),
    Layer.provide(serverProtocol(main)),
  );
  return Effect.runPromise(
    clientOn(loadPage()).pipe(
      Effect.flatMap((client) => use(client, loadPage)),
      Effect.provide(server),
      Effect.scoped,
    ),
  );
};

const note = (text: string) =>
  JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
const doc = note('नमस्ते दुनिया, क्षत्रिय   "quotes" </script> 😀');
const open = (client: Client) => client.chooseFolder({ unsaved: null });
const initial = { theme: "system", sidebarWidth: 260, sidebarOpen: true } as const;
const grey = { look: PLAIN, accent: "graphite" } as const;

/** A fresh notebook with its one page, inside a running session. */
const withNotebook = <A, E>(
  use: (client: Client, folder: string, first: Page) => Effect.Effect<A, E, Scope.Scope>,
  host: Partial<Host> = {},
) => {
  const root = temp();
  const folder = join(root, "notebook");
  return session(
    root,
    folder,
    (client) => Effect.flatMap(open(client), (made) => use(client, folder, made!.pages[0]!)),
    host,
  ).finally(() => rmSync(root, { recursive: true }));
};

/** The living pages as nested titles, such as "a(b c) d". */
const outline = (pages: readonly Page[], parent: string | null = null): string =>
  childrenOf(pages, parent)
    .map((page) => {
      const inside = outline(pages, page.id);
      return page.title + (inside && `(${inside})`);
    })
    .join(" ");

const readSchemaOf = (pages: readonly Page[], id: string) => readSchema(pageById(pages, id)?.schema) as DatabaseSchema;

/** Adds pages from [title, parent title] pairs and returns their ids by title. */
const addPages = (client: Client, folder: string, pages: Array<[title: string, parent?: string]>) =>
  Effect.gen(function* () {
    const ids: Record<string, string> = {};
    for (const [title, parent] of pages) {
      const id = (ids[title] = crypto.randomUUID());
      yield* client.createPage({ folder, id, parent: parent ? ids[parent]! : null });
      yield* client.savePage({ folder, id, title, doc: note(`text of ${title}`) });
    }
    return ids;
  });

test("a new notebook has one untitled page, and it survives save, close and reopen", async () => {
  const root = temp();
  const folder = join(root, "notebook");

  const id = await session(root, folder, (client) =>
    Effect.gen(function* () {
      expect(yield* client.load()).toEqual({
        folder: null, pages: [], lastPage: null, theme: grey, settings: initial, projects: [], newProjectIn: null, notice: null,
      });
      const { pages } = (yield* open(client))!;
      expect(pages.map((page) => [page.title, page.parent, page.deletedAt])).toEqual([["", null, null]]);
      const id = pages[0]!.id;
      expect(yield* client.openPage({ folder, id })).toBe(EMPTY_DOC);
      yield* client.savePage({ folder, id, title: "older", doc: note("older") });
      yield* client.savePage({ folder, id, title: "पुरानी डायरी", doc });
      return id;
    }),
  );
  expect(readdirSync(folder)).toEqual(["notes.db"]); // No journal left: closed cleanly.

  await session(root, null, (client) =>
    Effect.gen(function* () {
      const { pages } = yield* client.load();
      expect(pages.map((page) => page.title)).toEqual(["पुरानी डायरी"]);
      expect(yield* client.openPage({ folder, id })).toBe(doc);
    }),
  );
  rmSync(root, { recursive: true });
});

const proofNotebook = (folder: string, doc: string | null) => {
  mkdirSync(folder, { recursive: true });
  const db = new Database(join(folder, "notes.db"));
  db.run("CREATE TABLE note (id INTEGER PRIMARY KEY, doc TEXT NOT NULL, updated_at INTEGER NOT NULL)");
  if (doc !== null) db.run("INSERT INTO note VALUES (1, ?, 1700000000000)", [doc]);
  db.close();
};

test("a proof notebook becomes a page with its text intact", async () => {
  const unreadable = '{"type":"doc"';
  for (const [old, now] of [[doc, doc], [null, EMPTY_DOC], [unreadable, unreadable]] as const) {
    const root = temp();
    const folder = join(root, "notebook");
    proofNotebook(folder, old);
    for (let run = 0; run < 2; run++) // The second time there is nothing left to migrate.
      await session(root, folder, (client) =>
        Effect.gen(function* () {
          const { pages } = (yield* open(client))!;
          expect(pages.length).toBe(1);
          if (old) expect(pages[0]!.updatedAt).toBe(1700000000000);
          expect(yield* client.openPage({ folder, id: pages[0]!.id })).toBe(now);
          if (old === doc) expect((yield* client.search({ folder, query: "दुनिया" })).length).toBe(1);
        }),
      );
    rmSync(root, { recursive: true });
  }
});

test("a notebook from a newer app is refused and left alone", async () => {
  const root = temp();
  const folder = join(root, "notebook");
  proofNotebook(folder, doc);
  const file = join(folder, "notes.db");
  const db = new Database(file);
  db.run("PRAGMA user_version = 99");
  db.close();
  const before = readFileSync(file);
  const error = await session(root, folder, (client) => Effect.flip(open(client)));
  expect(error.message).toContain("newer version of Daftar");
  expect(readFileSync(file).equals(before)).toBe(true);
  rmSync(root, { recursive: true });
});

test("a missing notebook shows the picker and is not recreated", async () => {
  const root = temp();
  const folder = join(root, "notebook");
  await session(root, folder, open);
  rmSync(folder, { recursive: true });

  const state = await session(root, null, (client) =>
    // Changing a setting meanwhile must not make it forget the folder.
    Effect.tap(client.load(), () => client.saveSettings({ ...initial, theme: "dark" })),
  );
  expect(state.folder).toBeNull();
  expect(state.notice).toContain(folder);
  expect(existsSync(folder)).toBe(false);
  expect((await session(root, null, (client) => client.load())).notice).toContain(folder);
  rmSync(root, { recursive: true });
});

test("settings are remembered, and old or damaged files still work", async () => {
  const root = temp();
  const folder = join(root, "notebook");
  const file = join(root, "support", "settings.json");
  await session(root, folder, open);
  const look = { mode: "dark", colours: ["#e5484d", "#0090ff"], strength: 60, grain: 20 } as const;
  const settings = { theme: "dark", sidebarWidth: 300, sidebarOpen: false } as const;
  const old = { ...settings, look, accent: "teal", lastPage: "x" } as const;

  for (const [text, shown, theme, lastPage] of [
    [{ folder }, initial, grey, null],
    [{ folder, look: "yellow", accent: "gold", theme: 3, sidebarWidth: 9999, lastPage: {} }, { ...initial, sidebarWidth: 380 }, grey, null],
    [{ folder, panelWidth: 340 }, { ...initial, panelWidth: 340 }, grey, null],
    [{ folder, panelWidth: 9999 }, { ...initial, panelWidth: 600 }, grey, null],
    [{ folder, panelWidth: -1 }, { ...initial, panelWidth: 200 }, grey, null],
    [{ folder, panelWidth: "340" }, initial, grey, null],
    [{ folder, ...old }, settings, { look, accent: "teal" }, "x"],
    [{ folder, ...old, look: "grey" }, settings, { look: PLAIN, accent: "teal" }, "x"], // Looks of the first versions.
    [{ folder, ...old, look: null }, settings, { look: PLAIN, accent: "teal" }, "x"],
    // Each part of a look falls back alone.
    [{ folder, ...old, look: { ...look, mode: "sepia", strength: "60" } }, settings, { look: { ...look, mode: "auto", strength: 0 }, accent: "teal" }, "x"],
    [{ folder, ...old, look: { ...look, strength: 1e9, grain: -3 } }, settings, { look: { ...look, strength: 100, grain: 0 }, accent: "teal" }, "x"],
    [{ folder, ...old, look: { ...look, colours: ["red;}", "#E5484D", 7, ...look.colours, "#000000", "#ffffff"] } }, settings, { look: { ...look, colours: [...look.colours, "#000000"] }, accent: "teal" }, "x"],
    [{ folder, ...old, look: { ...look, colours: "#000000" } }, settings, { look: { ...look, colours: PLAIN.colours }, accent: "teal" }, "x"],
  ] as const) {
    rmSync(join(folder, "daftar.json"), { force: true });
    writeFileSync(file, JSON.stringify(text));
    const state = await session(root, null, (client) => client.load());
    expect([state.folder, state.settings, state.theme, state.lastPage]).toEqual([folder, shown, theme, lastPage]);
    expect(state.projects.map((each) => each.folder)).toEqual([folder]);
  }
  await session(root, null, (client) => Effect.andThen(client.saveSettings({ ...settings, theme: "light" }), client.saveLastPage({ folder, id: "y" })));
  const state = await session(root, null, (client) => client.load());
  expect([state.folder, state.settings, state.lastPage]).toEqual([folder, { ...settings, theme: "light" }, "y"]);

  // The panel's own width can be taken away again, also on disk.
  await session(root, null, (client) => client.saveSettings({ ...settings, panelWidth: 340 }));
  expect(JSON.parse(readFileSync(file, "utf8")).panelWidth).toBe(340);
  await session(root, null, (client) => client.saveSettings(settings));
  expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ ...settings, folder, projects: [{ folder, lastPage: "y" }] });
  expect(readFileSync(file, "utf8")).not.toContain("panelWidth");

  // Nor can the page save what would end up in a stylesheet.
  for (const wrong of [{ colours: ["red"] }, { colours: [] }, { colours: Array(4).fill("#000000") }, { strength: 101 }, { grain: Number.NaN }])
    await session(root, null, (client) => client.saveTheme({ folder, theme: { accent: "teal", look: { ...look, ...wrong } } })).then(
      () => expect.unreachable(),
      () => {},
    );
  expect((await session(root, null, (client) => client.load())).theme).toEqual(state.theme);

  for (const text of ["", "null", "{", "[]", '{"projects":7}', '{"projects":[null,1,{"folder":2},{"folder":""}],"folder":""}']) {
    writeFileSync(file, text);
    const { settings, projects } = await session(root, null, (client) => client.load());
    expect([settings, projects]).toEqual([initial, []]);
  }
  // What is good in a list is kept, once, and the open project is always in it.
  writeFileSync(file, JSON.stringify({ folder, projects: [{ folder: "/a", lastPage: 1 }, { folder: "/b" }, 3, { folder: "/a" }] }));
  expect((await session(root, null, (client) => client.load())).projects.map((each) => [each.folder, each.found])).toEqual([["/a", false], ["/b", false], [folder, true]]);
  rmSync(root, { recursive: true });
});

test("saves that cannot reach the notebook fail loudly", () =>
  withNotebook((client, folder, { id }) =>
    Effect.gen(function* () {
      const save = (change: { folder?: string; id?: string; doc?: string }) =>
        client.savePage({ folder, id, title: "", doc, ...change });
      expect((yield* Effect.flip(save({ folder: "/elsewhere" }))).message).toContain("not open");
      yield* save({});
      const blocks = (...content: unknown[]) => JSON.stringify({ type: "doc", content });
      for (const bad of [
        "", "null", "text", "[]", '{"type":"doc"}', '{"type":"p","content":[]}',
        blocks(1), blocks({}), blocks({ type: "paragraph", content: {} }), blocks({ type: "text" }),
        blocks({ type: "paragraph", attrs: 1 }), blocks({ type: "paragraph", content: [{ type: "text", text: "a", marks: [{}] }] }),
      ])
        expect((yield* Effect.flip(save({ doc: bad }))).message).toContain("invalid page");
      expect((yield* Effect.flip(save({ id: "nothing" }))).message).toContain("no longer exists");
      expect((yield* client.load()).pages.length).toBe(1); // A save never creates a page.
      expect(yield* client.openPage({ folder, id })).toBe(doc);
    }),
  ));

testMovable("saves fail while the notebook is moved away, and work again once it is back", () =>
  withNotebook((client, folder, { id }) =>
    Effect.gen(function* () {
      const save = () => client.savePage({ folder, id, title: "", doc });
      renameSync(folder, `${folder}-moved`);
      expect((yield* Effect.flip(save())).message).toContain("moved or replaced");
      renameSync(`${folder}-moved`, folder);
      yield* save(); // Works again once the folder is back.

      const [file, away] = [join(folder, "notes.db"), join(folder, "away.db")];
      renameSync(file, away);
      yield* Effect.sleep("300 millis"); // SQLite notices that its file was moved.
      expect((yield* Effect.flip(save())).message).toContain("moved or replaced");
      renameSync(away, file);
      yield* save(); // And once only the file is back.
      expect(yield* client.openPage({ folder, id })).toBe(doc);
    }),
  ));

testMovable("a replaced notes.db is never overwritten, and choosing its folder again loads it", async () => {
  const asked: string[] = [];
  let agree = false;
  await withNotebook(
    (client, folder, { id }) =>
      Effect.gen(function* () {
        const file = join(folder, "notes.db");
        const save = (text: string) => client.savePage({ folder, id, title: "", doc: note(text) });
        yield* save("backup");
        copyFileSync(file, `${folder}-backup`);
        yield* save("newer");
        rmSync(file);
        copyFileSync(`${folder}-backup`, file);

        const { message } = yield* Effect.flip(save("unsaved"));
        expect(message).toContain("moved or replaced");
        expect((yield* Effect.flip(client.trashPage({ folder, id }))).message).toContain("moved or replaced");
        expect(yield* client.chooseFolder({ unsaved: message })).toBeNull(); // Declined.
        agree = true;
        expect((yield* client.chooseFolder({ unsaved: message }))!.pages[0]!.id).toBe(id);
        expect(yield* client.openPage({ folder, id })).toBe(note("backup"));
        expect(asked).toEqual([message, message]);

        rmSync(file); // Deleted outright: the folder opens as a new, empty notebook.
        const { pages } = (yield* open(client))!;
        expect(pages.map((page) => page.id)).not.toContain(id);
        expect(pages.length).toBe(1);
      }),
    { confirmDiscard: async (reason) => (asked.push(reason), agree) },
  );
});

test("pages move anywhere except inside themselves", () =>
  withNotebook((client, folder, first) =>
    Effect.gen(function* () {
      yield* client.trashPage({ folder, id: first.id });
      const ids = yield* addPages(client, folder, [["a"], ["b"], ["c", "a"], ["d", "c"], ["e", "a"]]);
      const move = (page: string, parent: string | null, before: string | null = null) =>
        client.movePage({ folder, id: ids[page]!, parent: parent && ids[parent]!, before: before && ids[before]! });
      const at = Effect.map(client.load(), ({ pages }) => outline(pages));
      expect(yield* at).toBe("a(c(d) e) b");

      expect(outline(yield* move("b", null, "a"))).toBe("b a(c(d) e)");
      expect(outline(yield* move("e", "a", "c"))).toBe("b a(e c(d))");
      expect(outline(yield* move("c", null, "a"))).toBe("b c(d) a(e)");
      expect(outline(yield* move("a", "d"))).toBe("b c(d(a(e)))");

      for (const inside of ["c", "d", "a", "e"])
        expect((yield* Effect.flip(move("c", inside))).message).toContain("inside itself");
      expect((yield* Effect.flip(move("b", null, "e"))).message).toContain("not there");
      expect((yield* Effect.flip(client.movePage({ folder, id: ids.b!, parent: first.id, before: null }))).message).toContain("trash");
      expect(yield* at).toBe("b c(d(a(e)))");
    }),
  ));

test("the trash takes subpages along and gives back exactly those", () =>
  withNotebook((client, folder, first) =>
    Effect.gen(function* () {
      yield* client.trashPage({ folder, id: first.id });
      const ids = yield* addPages(client, folder, [["a"], ["b", "a"], ["c", "b"], ["d", "a"], ["z"]]);
      const page = (title: string) => ({ folder, id: ids[title]! });

      expect(outline(yield* client.trashPage(page("d")))).toBe("a(b(c)) z");
      expect(outline(yield* client.trashPage(page("a")))).toBe("z");
      expect((yield* Effect.flip(client.openPage(page("c")))).message).toContain("trash");
      expect((yield* Effect.flip(client.updatePage({ ...page("c"), icon: "sun" }))).message).toContain("trash");
      expect((yield* Effect.flip(client.createPage({ folder, id: crypto.randomUUID(), parent: ids.b! }))).message).toContain("trash");
      // A last save still lands, and does not bring the page back.
      yield* client.savePage({ ...page("c"), title: "c", doc: note("late") });
      expect(outline((yield* client.load()).pages)).toBe("z");

      expect(outline(yield* client.restorePage(page("a")))).toBe("a(b(c)) z"); // "d" was deleted earlier.
      expect(yield* client.openPage(page("c"))).toBe(note("late"));
      yield* client.trashPage(page("a"));
      expect(outline(yield* client.restorePage(page("d")))).toBe("z d"); // Its parent is gone.

      expect((yield* Effect.flip(client.deletePage(page("z")))).message).toContain("only a page in the trash");
      yield* client.restorePage(page("a"));
      yield* client.trashPage(page("c"));
      yield* client.trashPage(page("a"));
      const left = yield* client.deletePage(page("a"));
      expect(left.map(({ title }) => title).sort()).toEqual(["", "c", "d", "z"]); // "c" was deleted on its own.
      expect(outline(yield* client.restorePage(page("c")))).toBe("z d c");
      expect((yield* Effect.flip(client.restorePage(page("a")))).message).toContain("no longer exists");
    }),
  ));

test("icon, cover, favorite and title are checked and stored", () =>
  withNotebook((client, folder, { id }) =>
    Effect.gen(function* () {
      const [page] = yield* client.updatePage({ folder, id, title: " two\nlines ", icon: "sun", cover: "plum", favorite: true });
      expect(page).toMatchObject({ title: "two lines", icon: "sun", cover: "plum", favorite: true });
      expect((yield* client.updatePage({ folder, id, cover: null }))[0]).toMatchObject({ icon: "sun", cover: null });
      for (const bad of [{ icon: "toString" }, { icon: "<svg>" }, { cover: "red" }])
        yield* Effect.flip(client.updatePage({ folder, id, ...bad }));
      for (const bad of [id, "", "../x"]) yield* Effect.flip(client.createPage({ folder, id: bad, parent: null }));
    }),
  ));

test("a row's history and Restore come through the bridge", () =>
  withNotebook((client, folder) =>
    Effect.gen(function* () {
      const database = crypto.randomUUID();
      const row = (yield* client.createDatabase({ folder, id: database, parent: null })).find((page) => page.parent === database)!.id;
      yield* client.updatePage({ folder, id: row, title: "रवि" });
      const [entry, ...rest] = yield* client.history({ folder, id: row });
      expect(rest).toEqual([]);
      expect(entry).toEqual({ id: 1, time: entry!.time, kind: "title", restored: false, column: null, was: "", now: "रवि", restorable: true });
      const pages = yield* client.restoreChange({ folder, id: row, change: 1 });
      expect(pages.find((page) => page.id === row)!.title).toBe("");
      expect((yield* Effect.flip(client.restoreChange({ folder, id: row, change: 1 }))).message).toBe("Cannot restore this change: the row already has this name.");
      expect((yield* Effect.flip(client.history({ folder, id: crypto.randomUUID() }))).message).toContain("Cannot read the history: this page no longer exists.");
    }),
  ));

test("search finds titles and text, in English and Hindi", () =>
  withNotebook((client, folder, first) =>
    Effect.gen(function* () {
      const ids = yield* addPages(client, folder, [["Site visit"], ["Packing"], ["पुरानी डायरी"]]);
      yield* client.savePage({ folder, id: ids["Packing"]!, title: "Packing", doc: note("Take the caf\u0065\u0301 keys on the VISIT") });
      yield* client.savePage({ folder, id: ids["पुरानी डायरी"]!, title: "पुरानी डायरी", doc: note("आज का काम आज ही पूरा करें। फ़ोन करना") });
      const found = (query: string) =>
        Effect.map(client.search({ folder, query }), (hits) => hits.map((hit) => [hit.id, hit.title?.[1] ?? hit.text?.[1]]));

      expect(yield* found("visit")).toEqual([[ids["Site visit"], "visit"], [ids["Packing"], "VISIT"]]); // Titles first.
      expect(yield* found("CAF\u00c9")).toEqual([[ids["Packing"], "caf\u00e9"]]); // Composed finds decomposed.
      expect(yield* found("पूरा")).toEqual([[ids["पुरानी डायरी"], "पूरा"]]);
      expect(yield* found("\u095eोन")).toEqual([[ids["पुरानी डायरी"], "फ़ोन".normalize("NFC")]]);
      expect(yield* found("पुरनी")).toEqual([]); // A missing vowel sign is a different word.
      expect(yield* found("  ")).toEqual([]);
      expect(yield* found("%")).toEqual([]);
      yield* client.trashPage({ folder, id: ids["Packing"]! });
      expect(yield* found("café")).toEqual([]);
      expect(yield* found("text")).toEqual([[ids["Site visit"], "text"]]);
      expect(first.title).toBe("");
    }),
  ));

test("a search match is cut out cleanly", () => {
  expect(findIn("one\ntwo THREE four\nfive", "three")).toEqual(["two ", "THREE", " four"]);
  expect(findIn("कि क्षत्रिय", "क")).toEqual(["", "कि", " क्षत्रिय"]); // Never half a letter.
  expect(findIn("İİ Istanbul x", "x")).toEqual(["İİ Istanbul ", "x", ""]);
  const long = findIn(`${"word ".repeat(30)}needle end`, "needle")!;
  expect(long[0].startsWith("…word")).toBe(true);
  expect(long[0].length).toBeLessThan(40);
});

test("the text after a match is never cut inside a letter", () => {
  const family = "👨‍👩‍👧";
  const [, , after] = findIn(`x${"a".repeat(158)}${family} end`, "x")!;
  expect(after).toBe("a".repeat(158));
  expect(findIn(`x${"कि".repeat(100)}`, "x")![2]).toBe("कि".repeat(80));
  expect(findIn(`x${"a".repeat(200)}`, "x")![2].length).toBe(160);
});

test("only web and mail links are opened", async () => {
  const opened: string[] = [];
  await withNotebook(
    (client) =>
      Effect.gen(function* () {
        yield* client.openLink({ url: "https://example.com/a?b=1" });
        yield* client.openLink({ url: "mailto:a@example.com" });
        for (const url of ["file:///etc/passwd", "javascript:alert(1)", "/Applications", "x-apple.systempreferences:", ""])
          yield* Effect.flip(client.openLink({ url }));
      }),
    { openExternal: (url) => (opened.push(url), true) },
  );
  expect(opened).toEqual(["https://example.com/a?b=1", "mailto:a@example.com"]);
});

test("the window title is one plain line", async () => {
  const titles: string[] = [];
  await session(
    temp(),
    null,
    (client) =>
      Effect.gen(function* () {
        for (const title of ["Studio handbook", "a\nb\u202e\u0007", "  ", "", "क्\u200dष", "x".repeat(300), "a" + "क्षि".repeat(130)])
          yield* client.setTitle({ title });
      }),
    { setTitle: (title) => titles.push(title) },
  );
  expect(titles).toEqual([
    "Studio handbook — Daftar",
    "a b — Daftar",
    "Daftar",
    "Daftar",
    "क्\u200dष — Daftar",
    `${"x".repeat(120)} — Daftar`,
    `a${"क्षि".repeat(119)} — Daftar`, // Cut between letters, never inside the conjunct.
  ]);
});

test("cancelling the picker changes nothing, and it is told which notebook is open", async () => {
  const root = temp();
  const folder = join(root, "notebook");
  const told: Array<string | null> = [];
  const picks = [folder, null];
  await session(
    root,
    null,
    (client) =>
      Effect.gen(function* () {
        const { id } = (yield* open(client))!.pages[0]!;
        expect(yield* open(client)).toBeNull();
        yield* client.savePage({ folder, id, title: "", doc }); // Still open.
      }),
    { pickFolder: async (current) => (told.push(current), picks.shift()!) },
  );
  expect(told).toEqual([null, folder]);
  rmSync(root, { recursive: true });
});

// App bundles exist only on a Mac.
test.skipIf(process.platform === "win32")("a folder inside an app bundle is refused", async () => {
  const root = temp();
  const inside = join(root, "Daftar.app", "Contents", "MacOS");
  mkdirSync(inside, { recursive: true });
  const error = await session(root, inside, (client) => Effect.flip(open(client)));
  expect(error.message).toContain("inside an app");
  expect(readdirSync(inside)).toEqual([]);
  rmSync(root, { recursive: true });
});

test("other calls still run while closeRequested is pending", async () => {
  const root = temp();
  const errors: Array<string | null> = [];
  await session(
    root,
    null,
    (client) =>
      Effect.gen(function* () {
        const order: string[] = [];
        yield* Effect.all(
          [
            Effect.tap(client.closeRequested(), () => Effect.sync(() => order.push("close"))),
            Effect.tap(client.load(), () => Effect.sync(() => order.push("load"))),
          ],
          { concurrency: "unbounded" },
        );
        expect(order).toEqual(["load", "close"]);
        yield* client.flushed({ error: "disk full" });
      }),
    { flushed: async (error) => void errors.push(error) },
  );
  expect(errors).toEqual(["disk full"]);
  rmSync(root, { recursive: true });
});

test("a reloaded page gets replies while the old page's call is pending", async () => {
  const root = temp();
  await session(
    root,
    null,
    (client, loadPage) =>
      Effect.gen(function* () {
        yield* Effect.forkScoped(client.closeRequested());
        yield* Effect.sleep(20);
        const reloaded = yield* clientOn(loadPage());
        yield* Effect.forkScoped(reloaded.closeRequested());
        for (let i = 0; i < 3; i++) expect((yield* reloaded.load()).folder).toBeNull();
      }),
    { closeRequested: () => new Promise(() => {}) },
  );
  rmSync(root, { recursive: true });
});

test("messages that are not objects are ignored", async () => {
  const root = temp();
  await session(root, null, (_, loadPage) =>
    Effect.gen(function* () {
      const bridge = loadPage();
      for (const junk of [null, 1, "text"]) yield* bridge.send(junk);
      const client = yield* clientOn(bridge);
      expect((yield* client.load()).folder).toBeNull();
    }),
  );
  rmSync(root, { recursive: true });
});

/** Makes a notes.db with `fill`, then opens it. Returns the error, after checking that the file was not touched. */
const refused = async (fill: (db: Database) => void) => {
  const root = temp();
  const folder = join(root, "notebook");
  mkdirSync(folder);
  const file = join(folder, "notes.db");
  const db = new Database(file, { create: true });
  fill(db);
  db.close();
  const before = readFileSync(file);
  const { message } = await session(root, folder, (client) => Effect.flip(open(client)));
  expect(readFileSync(file).equals(before)).toBe(true);
  rmSync(root, { recursive: true });
  return message;
};

/** A notebook exactly as the first build of this format wrote it. Never change this to make a test pass. */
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
const addRow = (db: Database, id: unknown, parent: string | null = null, position: unknown = 0) =>
  db.run("INSERT INTO page VALUES (?, ?, ?, 'old', 'doc', NULL, 0, ?, 'x', 1700000000000, 1700000000000, NULL)", [id, parent, position, doc] as never);
const format1 = (db: Database) => {
  db.run(FORMAT_1);
  addRow(db, A);
  addRow(db, B, A);
  db.run("PRAGMA user_version = 1");
};

test("a notebook in today's format opens, also from WAL mode, and is then never in WAL mode", async () => {
  for (const wal of [false, true]) {
    const root = temp();
    const folder = join(root, "notebook");
    mkdirSync(folder);
    const file = join(folder, "notes.db");
    const db = new Database(file, { create: true });
    if (wal) db.run("PRAGMA journal_mode = WAL");
    format1(db);
    db.close();
    await session(root, folder, (client) =>
      Effect.gen(function* () {
        expect(outline((yield* open(client))!.pages)).toBe("old(old)");
        expect(yield* client.openPage({ folder, id: B })).toBe(doc);
        yield* client.savePage({ folder, id: B, title: "new", doc });
      }),
    );
    const after = new Database(file, { readonly: true });
    expect(after.query("PRAGMA journal_mode").get()).toEqual({ journal_mode: "delete" });
    expect(after.query("SELECT title FROM page WHERE id = ?").get(B)).toEqual({ title: "new" });
    after.close();
    rmSync(root, { recursive: true });
  }
});

test("a notes.db of something else is refused and not touched", async () => {
  const foreign = "not made by Daftar";
  expect(await refused((db) => db.run("CREATE TABLE contacts (name TEXT)"))).toContain(foreign);
  expect(await refused((db) => db.run("CREATE TABLE note (id INTEGER PRIMARY KEY, body TEXT)"))).toContain(foreign);
  const proof = "CREATE TABLE note (id INTEGER PRIMARY KEY, doc TEXT NOT NULL, updated_at INTEGER NOT NULL)";
  for (const rows of ["(1, 'a', 1), (2, 'b', 2)", "(7, 'a', 1)"])
    expect(await refused((db) => (db.run(proof), db.run(`INSERT INTO note VALUES ${rows}`)))).toContain(foreign);
  expect(await refused((db) => (db.run(proof), db.run("CREATE TABLE other (a)")))).toContain(foreign);

  for (const extra of [
    "CREATE TRIGGER t AFTER UPDATE ON page BEGIN DELETE FROM page; END",
    "CREATE VIEW v AS SELECT * FROM page",
    "CREATE TABLE other (a)",
    "CREATE INDEX i ON page(title)",
    "ALTER TABLE page ADD COLUMN extra TEXT",
  ])
    expect(await refused((db) => (format1(db), db.run(extra)))).toContain(foreign);
  expect(await refused((db) => (db.run("CREATE VIEW page AS SELECT 1 AS id"), db.run("PRAGMA user_version = 1")))).toContain(foreign);
  expect(
    await refused((db) => (db.run(FORMAT_1.replace("page(id)", "page(id) ON DELETE CASCADE")), db.run("PRAGMA user_version = 1"))),
  ).toContain(foreign);

  // Refused files in WAL mode stay as they are too.
  expect(await refused((db) => (db.run("PRAGMA journal_mode = WAL"), db.run("CREATE TABLE contacts (name TEXT)")))).toContain(foreign);
  expect(await refused((db) => (db.run("PRAGMA journal_mode = WAL"), db.run("PRAGMA user_version = 99")))).toContain("newer version");
});

test("a refused file with changes waiting in its WAL file is not touched", async () => {
  const root = temp();
  const [folder, source] = [join(root, "notebook"), join(root, "source.db")];
  mkdirSync(folder);
  const db = new Database(source, { create: true });
  db.run("PRAGMA journal_mode = WAL");
  db.run("CREATE TABLE contacts (name TEXT)");
  for (const end of ["", "-wal"]) copyFileSync(source + end, join(folder, `notes.db${end}`)); // As after a crash.
  db.close();
  const before = readFileSync(join(folder, "notes.db"));
  expect((await session(root, folder, (client) => Effect.flip(open(client)))).message).toContain("not made by Daftar");
  expect(readFileSync(join(folder, "notes.db")).equals(before)).toBe(true);
  rmSync(root, { recursive: true });
});

test("a damaged notebook is refused with a reason", async () => {
  expect(await refused((db) => (format1(db), addRow(db, "../x")))).toContain("id is not valid");
  expect(await refused((db) => (format1(db), addRow(db, crypto.randomUUID(), null, "first")))).toContain("wrong kind of value");
  expect(await refused((db) => (format1(db), db.run("UPDATE page SET doc = x'00' WHERE id = ?", [A])))).toContain("wrong kind of value");
  expect(await refused((db) => (format1(db), db.run("UPDATE page SET parent = ? WHERE id = ?", [B, A])))).toContain("inside itself");
});

test("a notes.db that is a link or a folder is refused", async () => {
  const root = temp();
  const folder = join(root, "notebook");
  const elsewhere = join(root, "elsewhere.db");
  mkdirSync(folder);
  symlinkSync(elsewhere, join(folder, "notes.db"));
  const message = () => session(root, folder, (client) => Effect.flip(open(client))).then((error) => error.message);
  expect(await message()).toContain("is a link");
  expect(existsSync(elsewhere)).toBe(false); // SQLite would have made it.
  rmSync(join(folder, "notes.db"));
  mkdirSync(join(folder, "notes.db"));
  expect(await message()).toContain("is a link or a folder");
  rmSync(root, { recursive: true });
});

const cp = (from: string, to: string) => Effect.promise(() => Bun.$`cp ${from} ${to}`);

test("a copy written over notes.db is noticed, never written to, and opens when the folder is chosen again", () =>
  withNotebook((client, folder, { id }) =>
    Effect.gen(function* () {
      const file = join(folder, "notes.db");
      const backup = `${folder}-backup`;
      const save = (text: string) => client.savePage({ folder, id, title: "", doc: note(text) });
      yield* save("backup");
      yield* cp(file, backup);
      for (let i = 0; i < 5; i++) yield* save(`own ${i}`); // Our own saves are not mistaken for it.

      yield* cp(backup, file);
      for (let i = 0; i < 2; i++) expect((yield* Effect.flip(save("unsaved"))).message).toContain("overwritten");
      expect((yield* Effect.flip(client.trashPage({ folder, id }))).message).toContain("overwritten");
      expect(readFileSync(file).equals(readFileSync(backup))).toBe(true);

      expect((yield* open(client))!.pages.length).toBe(1); // What the message says to do.
      expect(yield* client.openPage({ folder, id })).toBe(note("backup"));
      for (let i = 0; i < 3; i++) yield* save(`after ${i}`);
      expect(yield* client.openPage({ folder, id })).toBe(note("after 2"));
    }),
  ));

test("a copy with equally many changes, or a shorter one, is noticed too", async () => {
  const root = temp();
  const [folder, other] = [join(root, "notebook"), join(root, "other")];
  await session(root, other, open);
  const file = join(folder, "notes.db");
  await session(root, folder, (client) =>
    Effect.gen(function* () {
      const save = (text: string) => client.savePage({ folder, id, title: "", doc: note(text) });
      const id = (yield* open(client))!.pages[0]!.id;
      yield* cp(join(other, "notes.db"), file); // Both are brand new, so SQLite sees no difference.
      expect((yield* Effect.flip(save("unsaved"))).message).toContain("overwritten");
      expect(readFileSync(file).equals(readFileSync(join(other, "notes.db")))).toBe(true);
    }),
  );
  await session(root, folder, (client) =>
    Effect.gen(function* () {
      const id = (yield* open(client))!.pages[0]!.id;
      const save = (text: string) => client.savePage({ folder, id, title: "", doc: note(text) });
      yield* save("long ".repeat(100_000));
      yield* cp(join(other, "notes.db"), file); // Reading past its end is a disk error, which makes the engine reopen.
      for (let i = 0; i < 2; i++) expect((yield* Effect.flip(save("unsaved"))).message).toContain("overwritten");
      expect(readFileSync(file).equals(readFileSync(join(other, "notes.db")))).toBe(true);
    }),
  );
  rmSync(root, { recursive: true });
});

testMovable("opening the file again after a disk error does not accept a copy written over it", () =>
  withNotebook((client, folder, { id }) =>
    Effect.gen(function* () {
      const [file, away, backup] = [join(folder, "notes.db"), join(folder, "away.db"), `${folder}-backup`];
      const save = (text: string) => client.savePage({ folder, id, title: "", doc: note(text) });
      yield* save("backup");
      yield* cp(file, backup);
      yield* save("newer");
      renameSync(file, away);
      yield* Effect.sleep("300 millis");
      yield* Effect.flip(save("unsaved"));
      renameSync(away, file); // From here on SQLite answers every call with a disk error.
      yield* cp(backup, file);
      expect((yield* Effect.flip(save("unsaved"))).message).toContain("overwritten");
      expect(readFileSync(file).equals(readFileSync(backup))).toBe(true);
    }),
  ));

test("a new file time alone does not stop saving", () =>
  withNotebook((client, folder, { id }) =>
    Effect.gen(function* () {
      utimesSync(join(folder, "notes.db"), 1, 1);
      yield* client.savePage({ folder, id, title: "", doc });
      expect(yield* client.openPage({ folder, id })).toBe(doc);
    }),
  ));

testMovable("loading works again after the folder was moved and put back", () =>
  withNotebook((client, folder) =>
    Effect.gen(function* () {
      const [file, away] = [join(folder, "notes.db"), join(folder, "away.db")];
      renameSync(file, away);
      yield* Effect.sleep("300 millis");
      // Only the Mac's own SQLite refuses to read a file that was moved. Others go on with the open one.
      if (process.platform === "darwin") yield* Effect.flip(client.load());
      renameSync(away, file);
      expect((yield* client.load()).pages.length).toBe(1);
    }),
  ));

test("the page tree handles deep nesting, loops and many pages", () => {
  const at = (id: string, parent: string | null, deletedAt: number | null = null) => ({ id, parent, deletedAt, position: 0, createdAt: 0 });
  const deep = Array.from({ length: 20_000 }, (_, i) => at(`${i}`, i ? `${i - 1}` : null));
  const started = performance.now();
  expect(deep.filter((page) => isAlive(deep, page)).length).toBe(20_000);
  expect(insideOf(deep, "0").length).toBe(19_999);
  expect(ancestorsOf(deep, deep.at(-1)!).length).toBe(19_999);
  const trashed = deep.map((page) => (page.id === "5" ? { ...page, deletedAt: 1 } : page));
  expect(trashed.filter((page) => isAlive(trashed, page)).length).toBe(5);
  expect(performance.now() - started).toBeLessThan(2000); // It was over 10 s.
  const loop = [at("a", "b"), at("b", "a")];
  expect(ancestorsOf(loop, loop[0]!).map((page) => page.id)).toEqual(["b"]);
  expect(isAlive(loop, loop[0]!)).toBe(true);
});

/* ---------- folders of pages ---------- */

test("a folder holds pages, databases and folders, and nothing else holds a folder", () =>
  withNotebook((client, folder, first) =>
    Effect.gen(function* () {
      const [f, g, database] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
      const made = yield* client.createPageFolder({ folder, id: f, parent: null });
      expect(made.find((page) => page.id === f)).toMatchObject({ kind: "folder", icon: "folder", title: "", parent: null, props: null, schema: null });
      expect(first.kind).toBe("page");
      yield* client.createPageFolder({ folder, id: g, parent: f });
      yield* client.createDatabase({ folder, id: database, parent: g });
      const ids = yield* addPages(client, folder, [["a"], ["b", "a"]]);
      yield* client.updatePage({ folder, id: first.id, title: "first" });
      yield* client.updatePage({ folder, id: f, title: "F", icon: "sun" });
      yield* client.updatePage({ folder, id: f, icon: "folder" });
      yield* client.updatePage({ folder, id: g, title: "G" });
      yield* client.updatePage({ folder, id: database, title: "D" });
      const pages = yield* client.movePage({ folder, id: ids.a!, parent: f, before: g });
      expect(outline(pages)).toBe("first F(a(b) G(D))");

      const row = pages.find((page) => page.parent === database)!.id;
      const refused = <A, E extends { message: string }>(work: Effect.Effect<A, E>) => Effect.map(Effect.flip(work), (error) => error.message);
      for (const parent of [ids.a!, database, row]) {
        expect(yield* refused(client.movePage({ folder, id: g, parent, before: null }))).toContain("only goes inside another folder");
        expect(yield* refused(client.createPageFolder({ folder, id: crypto.randomUUID(), parent }))).toContain("only goes inside another folder");
      }
      expect(yield* refused(client.movePage({ folder, id: f, parent: g, before: null }))).toContain("a folder cannot be moved inside itself");
      expect(yield* refused(client.movePage({ folder, id: row, parent: f, before: null }))).toContain("stays in its database");
      expect(yield* refused(client.openPage({ folder, id: f }))).toContain("this is a folder");
      expect(yield* refused(client.savePage({ folder, id: f, title: "x", doc }))).toContain("this is a folder");
      expect(yield* refused(client.updatePage({ folder, id: f, cover: "plum" }))).toContain("no cover");
      expect(yield* refused(client.updatePage({ folder, id: f, favorite: true }))).toContain("cannot be a favorite");
      expect(yield* refused(client.updatePage({ folder, id: ids.a!, icon: "folder" }))).toContain("icon does not exist");
      const [name] = readSchemaOf(pages, database).columns;
      expect(yield* refused(client.setSchema({ folder, id: f, schema: readSchemaOf(pages, database) }))).toContain("not a database");
      expect(yield* refused(client.setCell({ folder, id: f, column: name!.id, value: "x" }))).toContain("not a row");
      const linked = { ...readSchemaOf(pages, database), columns: [name!, { id: "l", name: "L", type: "relation" as const, target: f, back: null }] };
      expect(yield* refused(client.setSchema({ folder, id: database, schema: linked }))).toContain("this page is not one");
      expect((yield* client.load()).pages).toEqual(pages); // None of that changed anything.

      expect((yield* client.search({ folder, query: "f" })).map((hit) => hit.id).sort()).toEqual([first.id, ids.b!, ids.a!].sort()); // "text of", not the folder F. In any order: they may have been saved in the same millisecond.
      expect(outline(yield* client.movePage({ folder, id: g, parent: null, before: f }))).toBe("first G(D) F(a(b))");
    }),
  ));

test("a folder goes to the trash and comes back with all that is in it", () =>
  withNotebook((client, folder, first) =>
    Effect.gen(function* () {
      const ids: Record<string, string> = {};
      for (const [title, parent] of [["F"], ["G", "F"], ["H", "G"]] as const) {
        yield* client.createPageFolder({ folder, id: (ids[title] = crypto.randomUUID()), parent: parent ? ids[parent]! : null });
        yield* client.updatePage({ folder, id: ids[title]!, title });
      }
      for (const [title, parent] of [["a", "F"], ["b", "a"], ["c", "H"]] as const) {
        yield* client.createPage({ folder, id: (ids[title] = crypto.randomUUID()), parent: ids[parent]! });
        yield* client.savePage({ folder, id: ids[title]!, title, doc: note(`text of ${title}`) });
      }
      yield* client.trashPage({ folder, id: first.id });
      const page = (title: string) => ({ folder, id: ids[title]! });
      expect(outline((yield* client.load()).pages)).toBe("F(G(H(c)) a(b))");

      expect(outline(yield* client.trashPage(page("F")))).toBe("");
      expect((yield* client.search({ folder, query: "text" })).length).toBe(0);
      expect((yield* Effect.flip(client.createPageFolder({ folder, id: crypto.randomUUID(), parent: ids.G! }))).message).toContain("trash");
      expect(outline(yield* client.restorePage(page("F")))).toBe("F(G(H(c)) a(b))");

      // A folder and a page whose place is no longer there come back at the top.
      yield* client.trashPage(page("H"));
      yield* client.trashPage(page("b"));
      yield* client.trashPage(page("F"));
      expect(outline(yield* client.restorePage(page("H")))).toBe("H(c)");
      const left = yield* client.deletePage(page("F"));
      expect(left.map((each) => each.title).sort()).toEqual(["", "H", "b", "c"]); // "b" was deleted on its own.
      expect(outline(yield* client.restorePage(page("b")))).toBe("H(c) b");
      expect(yield* client.openPage(page("c"))).toBe(note("text of c"));
    }),
  ));

/* ---------- projects ---------- */

const blue = { look: { mode: "dark", colours: ["#0090ff"], strength: 50, grain: 10 }, accent: "blue" } as const;
const jsonIn = (folder: string) => JSON.parse(readFileSync(join(folder, "daftar.json"), "utf8"));
/** Runs with two notebooks, "one" and "two", in the list, and "two" open. */
const withTwo = async <A, E>(use: (client: Client, one: string, two: string, root: string) => Effect.Effect<A, E, Scope.Scope>, host: Partial<Host> = {}) => {
  const root = realpathSync.native(temp());
  const [one, two] = [join(root, "one"), join(root, "two")];
  for (const folder of [one, two]) await session(root, folder, open);
  try {
    return await session(root, null, (client) => use(client, one, two, root), host);
  } finally {
    rmSync(root, { recursive: true });
  }
};

test("projects are listed, switched between, and each keeps its last page and its own theme", async () => {
  await withTwo((client, one, two, root) =>
    Effect.gen(function* () {
      const at = yield* client.load();
      expect(at).toMatchObject({ folder: two, newProjectIn: root, theme: grey, lastPage: null });
      expect(at.projects).toEqual([{ folder: one, name: "one", icon: "book", found: true }, { folder: two, name: "two", icon: "book", found: true }]);
      yield* client.saveTheme({ folder: two, theme: blue });
      yield* client.saveLastPage({ folder: two, id: "in two" });
      expect(yield* client.switchProject({ folder: two, unsaved: "lost" })).toBeNull(); // Already open.

      const first = (yield* client.switchProject({ folder: one, unsaved: null }))!;
      expect(first).toMatchObject({ folder: one, theme: grey, lastPage: null });
      expect((yield* Effect.flip(client.openPage({ folder: two, id: at.pages[0]!.id }))).message).toContain("not open");
      yield* client.saveLastPage({ folder: one, id: "in one" });
      expect(yield* client.switchProject({ folder: two, unsaved: null })).toMatchObject({ folder: two, theme: blue, lastPage: "in two" });
      expect(jsonIn(two)).toEqual(blue);
      expect(existsSync(join(one, "daftar.json"))).toBe(false);
    }),
  );
});

test("a project that cannot be opened leaves the open one open and usable", () =>
  withTwo((client, one, two, root) =>
    Effect.gen(function* () {
      const id = (yield* client.load()).pages[0]!.id;
      const works = Effect.gen(function* () {
        yield* client.savePage({ folder: two, id, title: "still here", doc });
        expect(yield* client.openPage({ folder: two, id })).toBe(doc);
        expect((yield* client.load()).folder).toBe(two);
      });
      const file = join(one, "notes.db");
      writeFileSync(file, "not a database at all, and long enough to be read as one".repeat(20));
      const bytes = readFileSync(file);
      yield* Effect.flip(client.switchProject({ folder: one, unsaved: null }));
      expect(readFileSync(file).equals(bytes)).toBe(true);
      yield* works;

      rmSync(file); // Never made again by a switch.
      expect((yield* Effect.flip(client.switchProject({ folder: one, unsaved: null }))).message).toContain("not found");
      expect(readdirSync(one)).toEqual([]);
      expect((yield* client.load()).projects.map((each) => each.found)).toEqual([false, true]);
      yield* works;

      const stranger = join(root, "stranger");
      yield* Effect.promise(() => session(join(root, "other app"), stranger, open));
      for (const folder of [stranger, `${two}/../one`, ""])
        expect((yield* Effect.flip(client.switchProject({ folder, unsaved: null }))).message).toContain("not in the list");
      for (const work of [client.saveTheme({ folder: stranger, theme: blue }), client.updateProject({ folder: stranger, name: "x" }), client.saveLastPage({ folder: stranger, id: null })])
        expect((yield* Effect.flip(work as Effect.Effect<unknown, { message: string }>)).message).toContain("not in the list");
      expect(readdirSync(stranger)).toEqual(["notes.db"]);
      yield* works;
    }),
  ));

test("unsaved text is asked about before another project opens", async () => {
  const asked: string[] = [];
  let agree = false;
  await withTwo(
    (client, one, two) =>
      Effect.gen(function* () {
        expect(yield* client.switchProject({ folder: one, unsaved: "disk full" })).toBeNull();
        expect(yield* client.createProject({ name: "new", parent: null, unsaved: "disk full" })).toBeNull();
        expect([(yield* client.load()).folder, existsSync(join(two, "..", "new"))]).toEqual([two, false]);
        agree = true;
        expect((yield* client.switchProject({ folder: one, unsaved: "really" }))!.folder).toBe(one);
        expect(asked).toEqual(["disk full", "disk full", "really"]);
      }),
    { confirmDiscard: async (reason) => (asked.push(reason), agree) },
  );
});

test("a project is made beside the open one or where the user picked, and never over anything", async () => {
  let pick: string | null = null;
  await withTwo(
    (client, one, two, root) =>
      Effect.gen(function* () {
        const create = (name: string, parent: string | null = null) => client.createProject({ name, parent, unsaved: null });
        const made = (yield* create("  Site: A/B  "))!;
        const folder = join(root, "Site A B");
        expect(made).toMatchObject({ folder, theme: grey, lastPage: null, notice: null });
        expect(made.pages.length).toBe(1);
        expect(made.projects.map((each) => each.name)).toEqual(["one", "two", "Site: A/B"]);
        expect(jsonIn(folder)).toEqual({ name: "Site: A/B" });

        const before = readdirSync(root).sort();
        for (const [name, why] of [["Site A B", "already exists"], ["one", "already exists"], [" \n ", "needs a name"]] as const)
          expect((yield* Effect.flip(create(name))).message).toContain(why);
        writeFileSync(join(root, "a file"), "x");
        expect((yield* Effect.flip(create("a file"))).message).toContain("already exists");
        expect(readdirSync(root).sort()).toEqual([...before, "a file"].sort());
        mkdirSync(join(root, "empty"));
        expect((yield* create("empty"))!.folder).toBe(join(root, "empty"));

        // Only where the folder dialog led.
        const elsewhere = join(root, "elsewhere");
        mkdirSync(elsewhere);
        expect((yield* Effect.flip(create("new", elsewhere))).message).toContain("not picked");
        expect(yield* client.pickProjectParent()).toBeNull();
        pick = elsewhere;
        expect(yield* client.pickProjectParent()).toBe(elsewhere);
        expect((yield* create("new", elsewhere))!.folder).toBe(join(elsewhere, "new"));

        pick = join(root, "Some.app", "Contents");
        mkdirSync(pick, { recursive: true });
        yield* client.pickProjectParent();
        if (process.platform !== "win32") {
          expect((yield* Effect.flip(create("new", pick))).message).toContain("inside an app");
          expect(readdirSync(pick)).toEqual([]);
        }
        expect((yield* client.load()).folder).toBe(join(elsewhere, "new"));
      }),
    { pickFolder: async () => pick },
  );
});

test("choosing a folder that is in the list already switches to it", async () => {
  let pick = "";
  await withTwo(
    (client, one, _two, root) =>
      Effect.gen(function* () {
        const link = join(root, "link");
        symlinkSync(one, link, "junction");
        pick = link;
        const state = (yield* open(client))!;
        expect([state.folder, state.projects.length]).toEqual([one, 2]);
        pick = join(root, "third");
        expect((yield* open(client))!.projects.map((each) => each.name)).toEqual(["one", "two", "third"]);
      }),
    { pickFolder: async () => pick },
  );
});

test("a project is renamed and gets an icon in its own file, where a newer app's settings stay", () =>
  withTwo((client, one, two) =>
    Effect.gen(function* () {
      writeFileSync(join(one, "daftar.json"), JSON.stringify({ later: { a: 1 }, accent: "teal" }));
      yield* client.updateProject({ folder: one, name: " Site\nvisits\u202e " });
      const [first] = yield* client.updateProject({ folder: one, icon: "truck" });
      expect(first).toEqual({ folder: one, name: "Site visits", icon: "truck", found: true });
      expect(jsonIn(one)).toEqual({ later: { a: 1 }, accent: "teal", name: "Site visits", icon: "truck" });
      expect(readdirSync(one).sort()).toEqual(["daftar.json", "notes.db"]);
      expect((yield* client.updateProject({ folder: one, name: "x".repeat(500) }))[0]!.name).toBe("x".repeat(80));
      expect((yield* client.updateProject({ folder: one, name: " " }))[0]!.name).toBe("one");
      expect((yield* Effect.flip(client.updateProject({ folder: one, icon: "toString" }))).message).toContain("icon does not exist");
      expect(existsSync(two)).toBe(true);
    }),
  ));

test("a project taken off the list keeps its files, and the open one stays on it", () =>
  withTwo((client, one, two) =>
    Effect.gen(function* () {
      expect((yield* Effect.flip(client.removeProject({ folder: two }))).message).toContain("it is open");
      expect((yield* client.removeProject({ folder: one })).map((each) => each.folder)).toEqual([two]);
      expect(existsSync(join(one, "notes.db"))).toBe(true);
      expect((yield* Effect.flip(client.switchProject({ folder: one, unsaved: null }))).message).toContain("not in the list");
    }),
  ));

test("a lost project that nothing could open can be taken off the list", async () => {
  const root = temp();
  const folder = join(root, "notebook");
  await session(root, folder, open);
  rmSync(folder, { recursive: true });
  await session(root, null, (client) => Effect.tap(client.removeProject({ folder }), (left) => Effect.sync(() => expect(left).toEqual([]))));
  expect(await session(root, null, (client) => client.load())).toMatchObject({ folder: null, projects: [], notice: null });
  rmSync(root, { recursive: true });
});

test("the theme of the whole app goes once to the project that was open, and to no other", async () => {
  const root = realpathSync.native(temp());
  const [folder, other] = [join(root, "notebook"), join(root, "other")];
  for (const each of [other, folder]) await session(root, each, open);
  const file = join(root, "support", "settings.json");
  const old = JSON.stringify({ folder, lastPage: "x", ...initial, ...blue });

  // It cannot be written at first: then it shows all the same, and waits.
  writeFileSync(file, old);
  mkdirSync(join(folder, "daftar.json.tmp", "in the way"), { recursive: true });
  for (let run = 0; run < 2; run++) {
    const state = await session(root, other, (client) =>
      Effect.gen(function* () {
        expect(yield* client.load()).toMatchObject({ folder, theme: blue, lastPage: "x" });
        yield* client.saveSettings({ ...initial, sidebarWidth: 300 });
        expect(yield* open(client)).toMatchObject({ folder: other, theme: grey });
        return (yield* client.switchProject({ folder, unsaved: null }))!;
      }),
    );
    expect(state).toMatchObject({ theme: blue, lastPage: "x" });
  }
  rmSync(join(folder, "daftar.json.tmp"), { recursive: true });
  expect((await session(root, null, (client) => client.load())).theme).toEqual(blue);
  expect(jsonIn(folder)).toEqual(blue);
  expect(readFileSync(file, "utf8")).not.toContain("#0090ff"); // Handed over.
  expect(existsSync(join(other, "daftar.json"))).toBe(false);

  // Once: the file is the project's own from here on.
  rmSync(join(folder, "daftar.json"));
  expect((await session(root, null, (client) => client.load())).theme).toEqual(grey);

  // What the project has of its own stays.
  writeFileSync(file, old);
  writeFileSync(join(folder, "daftar.json"), JSON.stringify({ accent: "pink" }));
  expect((await session(root, null, (client) => client.load())).theme).toEqual({ ...blue, accent: "pink" });
  rmSync(root, { recursive: true });
});

test("a theme chosen while the old one still waits is not replaced by it", async () => {
  const root = temp();
  const folder = join(root, "notebook");
  await session(root, folder, open);
  writeFileSync(join(root, "support", "settings.json"), JSON.stringify({ folder, ...blue }));
  mkdirSync(join(folder, "daftar.json.tmp", "in the way"), { recursive: true });
  await session(root, null, (client) =>
    Effect.gen(function* () {
      yield* Effect.flip(client.saveTheme({ folder, theme: grey }));
      expect((yield* client.load()).theme).toEqual(blue);
      rmSync(join(folder, "daftar.json.tmp"), { recursive: true });
      yield* client.saveTheme({ folder, theme: grey });
    }),
  );
  rmSync(join(folder, "daftar.json"));
  expect((await session(root, null, (client) => client.load())).theme).toEqual(grey);
  rmSync(root, { recursive: true });
});

test("a damaged or strange daftar.json never stops a notebook", () =>
  withTwo((client, one, two) =>
    Effect.gen(function* () {
      const file = join(one, "daftar.json");
      const plain = { name: "one", icon: "book" };
      const wrongs: Array<[string, object, object]> = [
        ["", plain, grey],
        ["[1]", plain, grey],
        ["{", plain, grey],
        [`{"name":"${"x".repeat(70_000)}"}`, plain, grey],
        [JSON.stringify({ name: 7, icon: "toString", look: "x", accent: "blue" }), plain, { ...grey, accent: "blue" }],
        [JSON.stringify({ name: "\u0000 \u202e", icon: "sun", look: { ...blue.look, colours: ["red;}"] } }), { name: "one", icon: "sun" }, { ...grey, look: { ...blue.look, colours: PLAIN.colours } }],
        [JSON.stringify({ name: `a\u0007b\n${"y".repeat(200)}`, ...blue }), { name: `a b ${"y".repeat(76)}`, icon: "book" }, blue],
      ];
      for (const [text, project, theme] of wrongs) {
        writeFileSync(file, text);
        const state = (yield* client.switchProject({ folder: one, unsaved: null }))!;
        expect([state.projects[0], state.theme, state.notice]).toEqual([{ folder: one, ...project, found: true } as never, theme as never, null]);
        yield* client.switchProject({ folder: two, unsaved: null });
      }
      if (process.platform === "win32") return;
      rmSync(file);
      yield* Effect.promise(() => Bun.$`mkfifo ${file}`); // Reading it would never end.
      expect((yield* client.load()).projects[0]).toMatchObject(plain);
      expect((yield* client.updateProject({ folder: one, name: "mine" }))[0]!.name).toBe("mine");
    }),
  ));

test("a list that changes while a folder is being looked up does not open another project", async () => {
  let pick = "";
  await withTwo(
    (client, one, two, root) =>
      Effect.gen(function* () {
        pick = join(root, "three");
        yield* open(client);
        const { realpath } = promises;
        const slow = spyOn(promises, "realpath").mockImplementation((async (path: string) => (await Bun.sleep(100), realpath(path))) as never);
        pick = two;
        const [state] = yield* Effect.all([open(client), Effect.delay(client.removeProject({ folder: one }), 30)], { concurrency: "unbounded" });
        slow.mockRestore();
        expect(state!.folder).toBe(two);
        expect(state!.projects.map((each) => each.name)).toEqual(["two", "three"]);
      }),
    { pickFolder: async () => pick },
  );
});

test("a new project does not go into a folder that was filled while the question was open", async () => {
  let place = "";
  await withTwo(
    (client, _one, two, root) =>
      Effect.gen(function* () {
        place = join(root, "new");
        const error = yield* Effect.flip(client.createProject({ name: "new", parent: null, unsaved: "disk full" }));
        expect(error.message).toContain("already exists");
        expect(readdirSync(place)).toEqual(["theirs.txt"]);
        expect((yield* client.load()).folder).toBe(two);
      }),
    {
      confirmDiscard: async () => {
        mkdirSync(place);
        writeFileSync(join(place, "theirs.txt"), "x");
        return true;
      },
    },
  );
});

test("the list says which folder has gone, also without opening anything", () =>
  withTwo((client, one, _two, root) =>
    Effect.gen(function* () {
      renameSync(one, join(root, "away"));
      yield* Effect.flip(client.switchProject({ folder: one, unsaved: null }));
      expect((yield* client.listProjects()).map((each) => each.found)).toEqual([false, true]);
    }),
  ));

test("a daftar.json that cannot be used is kept aside when it is replaced", () =>
  withTwo((client, one) =>
    Effect.gen(function* () {
      const file = join(one, "daftar.json");
      const texts = ['{"name":"Mine","later":1', JSON.stringify({ name: "x".repeat(70_000) }), "[1]"];
      for (const text of texts) {
        writeFileSync(file, text);
        expect((yield* client.updateProject({ folder: one, icon: "sun" }))[0]).toMatchObject({ name: "one", icon: "sun" });
      }
      expect(["daftar.json.bak", "daftar.json.2.bak", "daftar.json.3.bak"].map((name) => readFileSync(join(one, name), "utf8"))).toEqual(texts);
      rmSync(file);
      mkdirSync(join(file, "kept"), { recursive: true });
      yield* client.updateProject({ folder: one, name: "x" });
      expect(existsSync(join(one, "daftar.json.4.bak", "kept"))).toBe(true);
      // When the new one cannot be written, the old one goes back.
      writeFileSync(file, "{");
      mkdirSync(join(one, "daftar.json.tmp", "in the way"), { recursive: true });
      yield* Effect.flip(client.updateProject({ folder: one, name: "y" }));
      expect(readFileSync(file, "utf8")).toBe("{");
    }),
  ));

test("a theme that could not be read in time is not replaced by the grey that showed instead", () =>
  withTwo((client, _one, two) =>
    Effect.gen(function* () {
      yield* client.saveTheme({ folder: two, theme: blue });
      const { open } = promises;
      const slow = spyOn(promises, "open").mockImplementation(((path: string, how: never) => (path.startsWith(two) ? new Promise(() => {}) : open(path, how))) as never);
      try {
        expect((yield* client.load()).theme).toEqual(grey);
        const save = (look: object, accent: "teal" | "graphite") => client.saveTheme({ folder: two, theme: { look: { ...grey.look, ...look }, accent } });
        yield* save({}, "teal");
        expect(jsonIn(two)).toEqual({ look: blue.look, accent: "teal" });
        yield* save({ strength: 30 }, "teal");
        expect(jsonIn(two)).toEqual({ look: { ...blue.look, strength: 30 }, accent: "teal" });
        yield* save({}, "graphite"); // Back to what showed at first: that is chosen now.
        expect(jsonIn(two)).toEqual({ look: { ...blue.look, strength: 0 }, accent: "graphite" });
      } finally {
        slow.mockRestore();
      }
      yield* client.saveTheme({ folder: two, theme: blue });
      expect((yield* client.load()).theme).toEqual(blue);
      yield* client.saveTheme({ folder: two, theme: grey });
      expect(jsonIn(two)).toEqual(grey);
    }),
  ));

test("a disk that never answers holds one read, however often the list is read", () =>
  withTwo((client, one) =>
    Effect.gen(function* () {
      const { lstat } = promises;
      let stuck = 0;
      const dead = spyOn(promises, "lstat").mockImplementation(((path: string) => (path.startsWith(one) ? (stuck++, new Promise(() => {})) : lstat(path))) as never);
      try {
        for (let i = 0; i < 3; i++) expect((yield* client.load()).projects.map((each) => each.found)).toEqual([false, true]);
        expect(stuck).toBe(1);
      } finally {
        dead.mockRestore();
      }
    }),
  ));

test("a list read before a change is not given out after it", () =>
  withTwo((client, one) =>
    Effect.gen(function* () {
      yield* client.updateProject({ folder: one, name: "old" });
      const { open } = promises;
      const slow = spyOn(promises, "open").mockImplementation((async (path: string, how: never) => {
        const file = await open(path, how);
        const text = await file.readFile("utf8");
        await Bun.sleep(100);
        return { stat: () => file.stat(), readFile: async () => text, close: () => file.close() };
      }) as never);
      yield* Effect.forkScoped(client.load());
      yield* Effect.sleep(40);
      expect((yield* client.updateProject({ folder: one, name: "new" }))[0]!.name).toBe("new");
      slow.mockRestore();
    }),
  ));

test("a settings.json that cannot be read is kept, and the user is told", async () => {
  const root = temp();
  const support = join(root, "support");
  const file = join(support, "settings.json");
  mkdirSync(support);
  for (const [text, copy] of [["", "settings.json.bak"], ['{"projects":[{"folder":"/a"}', "settings.json.2.bak"], ["null", "settings.json.3.bak"]] as const) {
    writeFileSync(file, text);
    for (let run = 0; run < 2; run++) expect((await session(root, null, (client) => client.load())).notice).toContain("could not be read");
    expect([existsSync(join(support, copy)), readFileSync(file, "utf8")]).toEqual([false, text]); // Looking changes nothing.
    await session(root, null, (client) => Effect.andThen(client.saveSettings(initial), client.saveSettings({ ...initial, theme: "dark" })));
    expect(readFileSync(join(support, copy), "utf8")).toBe(text);
    expect((await session(root, null, (client) => client.load())).notice).toBeNull();
  }
  // When the new one cannot be written, the old one goes back, and the next start still says so.
  writeFileSync(file, "{");
  mkdirSync(join(support, "settings.json.tmp", "in the way"), { recursive: true });
  await session(root, null, (client) => Effect.andThen(Effect.flip(client.saveSettings(initial)), Effect.flip(client.saveSettings(initial))));
  expect([readFileSync(file, "utf8"), existsSync(join(support, "settings.json.4.bak"))]).toEqual(["{", false]);
  rmSync(join(support, "settings.json.tmp"), { recursive: true });
  expect((await session(root, null, (client) => client.load())).notice).toContain("could not be read");
  rmSync(file);
  mkdirSync(join(file, "kept"), { recursive: true });
  await session(root, null, (client) => client.saveSettings(initial));
  expect(existsSync(join(support, "settings.json.4.bak", "kept"))).toBe(true);
  expect(readdirSync(support).length).toBe(5);
  rmSync(root, { recursive: true });
});

test("a new project where a lost one was starts with none of its theme or last page", async () => {
  const root = realpathSync.native(temp());
  const [folder, lost] = [join(root, "notebook"), join(root, "lost")];
  await session(root, folder, open);
  const file = join(root, "support", "settings.json");
  writeFileSync(file, JSON.stringify({ folder, projects: [{ folder: lost, lastPage: "x", old: blue }, { folder, lastPage: null }] }));
  const made = (await session(root, null, (client) => client.createProject({ name: "lost", parent: null, unsaved: null })))!;
  expect(made).toMatchObject({ folder: lost, theme: grey, lastPage: null });
  expect(made.projects.map((each) => each.folder)).toEqual([lost, folder]);
  expect(jsonIn(lost)).toEqual({ name: "lost" });
  expect(readFileSync(file, "utf8")).not.toContain("#0090ff");
  rmSync(root, { recursive: true });
});

test("a theme that is in the project's file counts as saved, and goes along when the project leaves the list", async () => {
  const root = realpathSync.native(temp());
  const [folder, other] = [join(root, "notebook"), join(root, "other")];
  for (const each of [folder, other]) await session(root, each, open);
  const support = join(root, "support");
  writeFileSync(join(support, "settings.json"), JSON.stringify({ folder: other, projects: [{ folder, old: blue }, { folder: other, old: blue }] }));
  mkdirSync(join(other, "daftar.json.tmp", "in the way"), { recursive: true });
  await session(root, null, (client) =>
    Effect.gen(function* () {
      rmSync(join(other, "daftar.json.tmp"), { recursive: true });
      mkdirSync(join(support, "settings.json.tmp", "in the way"), { recursive: true });
      yield* client.saveTheme({ folder: other, theme: { ...blue, accent: "pink" } });
      expect(jsonIn(other).accent).toBe("pink");
      rmSync(join(support, "settings.json.tmp"), { recursive: true });
      yield* client.removeProject({ folder });
      expect(jsonIn(folder)).toEqual(blue);
    }),
  );
  rmSync(root, { recursive: true });
});

test("a save during a switch lands in its own project or is refused", async () => {
  const outcomes = new Set<string>();
  for (const wait of [0, 0, 1, 2, 4, 8])
    for (const saveFirst of [true, false])
      await withTwo((client, one, two) =>
        Effect.gen(function* () {
          // A copy has the same page ids, so a save that went astray would not be noticed by its id.
          copyFileSync(join(two, "notes.db"), join(one, "notes.db"));
          const { id } = (yield* client.load()).pages[0]!;
          const save = client.savePage({ folder: two, id, title: "saved", doc }).pipe(Effect.match({ onSuccess: () => "saved", onFailure: () => "refused" }));
          const work = [save, Effect.as(client.switchProject({ folder: one, unsaved: null }), "")].map((each, at) => ((at === 0) === saveFirst ? each : Effect.delay(each, wait)));
          const outcome = (yield* Effect.all(work, { concurrency: "unbounded" }))[0]!;
          outcomes.add(outcome);
          const titleIn = (folder: string) => {
            const db = new Database(join(folder, "notes.db"), { readonly: true });
            const { title } = db.query<{ title: string }, []>("SELECT title FROM page").get()!;
            db.close();
            return title;
          };
          expect([titleIn(one), titleIn(two)]).toEqual(["", outcome === "saved" ? "saved" : ""]);
          expect((yield* client.load()).folder).toBe(one);
        }),
      );
  expect(outcomes).toEqual(new Set(["saved", "refused"])); // Both really happened.
}, 20_000);
