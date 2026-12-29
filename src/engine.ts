import { existsSync } from "node:fs";
import { Effect, ScopedRef } from "effect";
import { Api, type Backdrop, type Command, type Workspace } from "./api.ts";
import { databaseIn, explain, type Notebook, openNotebook, orEngineError } from "./notebook.ts";
import { readSettings, type Stored, writeSettings } from "./settings.ts";
import { letters } from "./text.ts";

export type Host = {
  settingsFile: string;
  pickFolder: (current: string | null) => Promise<string | null>;
  confirmDiscard: (reason: string) => Promise<boolean>;
  openExternal: (url: string) => boolean;
  setTitle: (title: string) => void;
  setBackdrop: (backdrop: Backdrop) => boolean;
  nextCommand: Effect.Effect<Command>;
  closeRequested: () => Promise<void>;
  closeSeen: () => void;
  flushed: (error: string | null) => Promise<void>;
};

/** Only links a browser or mail app should open. Anything else could start a program. */
const webLink = (url: string) => {
  const link = new URL(url);
  if (!["http:", "https:", "mailto:"].includes(link.protocol))
    throw new Error("only web and mail links can be opened.");
  return link.href;
};

/** "<page title> — Daftar" on one plain line, the title cut to whole letters so the suffix stays; "Daftar" for none. */
export const windowTitle = (title: string) => {
  const clean = title.replace(/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]+/gu, " ").trim();
  const cut = Array.from(letters.segment(clean), (each) => each.segment).slice(0, 120).join("").trim();
  return cut ? `${cut} — Daftar` : "Daftar";
};

export const handlers = (host: Host) =>
  Api.toLayer(
    Effect.gen(function* () {
      const current = yield* ScopedRef.make<Notebook | null>(() => null);
      let notice: string | null = null;
      let settings = readSettings(host.settingsFile);

      const remember = (next: Stored) =>
        Effect.try({
          try: () => {
            settings = next; // Also when writing fails: it still holds until the app quits.
            writeSettings(host.settingsFile, next);
          },
          catch: (error) => error,
        });

      const last = settings.folder;
      if (last !== null) {
        // Check the file, not just the folder, so a lost notebook is not replaced by an empty one.
        if (!existsSync(databaseIn(last)))
          notice = `Last notebook not found: ${last}. If you moved it, choose its new folder.`;
        else {
          yield* ScopedRef.set(current, openNotebook(last)).pipe(
            Effect.catch((error) => Effect.sync(() => void (notice = error.message))),
          );
        }
      }

      const workspace = (notebook: Notebook | null) =>
        Effect.gen(function* () {
          const { folder: _, ...shown } = settings;
          return {
            folder: notebook?.folder ?? null,
            pages: notebook ? yield* notebook.list : [],
            settings: shown,
            notice,
          } satisfies Workspace;
        });

      /** SQLite on macOS gives up on a file for good once it was moved, even if it is put back. */
      const orReopened = <A, E>(notebook: Notebook, use: (notebook: Notebook) => Effect.Effect<A, E>) =>
        use(notebook).pipe(
          Effect.catch((error) =>
            explain(error).includes("disk I/O error") && notebook.inPlace()
              ? notebook.unchanged.pipe(
                  Effect.andThen(ScopedRef.set(current, openNotebook(notebook.folder))),
                  Effect.andThen(ScopedRef.get(current)),
                  Effect.flatMap((reopened) => use(reopened!)),
                )
              : Effect.fail(error),
          ),
        );

      const inNotebook = <A, E>(what: string, folder: string, use: (notebook: Notebook) => Effect.Effect<A, E>) =>
        Effect.gen(function* () {
          const notebook = yield* ScopedRef.get(current);
          if (notebook?.folder !== folder) return yield* Effect.fail(new Error(`${folder} is not open`));
          return yield* orReopened(notebook, use);
        }).pipe(orEngineError(what));

      return {
        load: () =>
          ScopedRef.get(current).pipe(
            Effect.flatMap((notebook) => (notebook ? orReopened(notebook, workspace) : workspace(null))),
            orEngineError("Cannot read the notebook"),
          ),
        chooseFolder: ({ unsaved }) =>
          Effect.gen(function* () {
            const before = yield* ScopedRef.get(current);
            const folder = yield* Effect.tryPromise(async () =>
              unsaved === null || (await host.confirmDiscard(unsaved))
                ? host.pickFolder(before?.folder ?? null)
                : null,
            ).pipe(orEngineError("Cannot show the folder dialog"));
            if (folder === null) return null;
            yield* ScopedRef.set(current, openNotebook(folder));
            notice = yield* remember({ ...settings, folder }).pipe(
              Effect.as(null),
              Effect.catch((error) => Effect.succeed(`Cannot remember this folder: ${explain(error)}`)),
            );
            return yield* workspace(yield* ScopedRef.get(current)).pipe(orEngineError("Cannot read the notebook"));
          }),
        saveSettings: (next) =>
          remember({ ...next, folder: settings.folder }).pipe(orEngineError("Cannot remember this setting")),

        openPage: ({ folder, id }) => inNotebook("Cannot open the page", folder, (notes) => notes.open(id)),
        savePage: ({ folder, id, title, doc }) => inNotebook("Not saved", folder, (notes) => notes.save(id, title, doc)),
        createPage: ({ folder, id, parent }) =>
          inNotebook("Cannot add a page", folder, (notes) => notes.create(id, parent)),
        updatePage: ({ folder, id, ...next }) =>
          inNotebook("Cannot change the page", folder, (notes) => notes.update(id, next)),
        movePage: ({ folder, id, parent, before }) =>
          inNotebook("Cannot move the page", folder, (notes) => notes.move(id, parent, before)),
        trashPage: ({ folder, id }) => inNotebook("Cannot delete the page", folder, (notes) => notes.trash(id)),
        restorePage: ({ folder, id }) => inNotebook("Cannot restore the page", folder, (notes) => notes.restore(id)),
        deletePage: ({ folder, id }) => inNotebook("Cannot delete the page", folder, (notes) => notes.remove(id)),
        createDatabase: ({ folder, id, parent }) =>
          inNotebook("Cannot add a database", folder, (notes) => notes.createDatabase(id, parent)),
        setSchema: ({ folder, id, schema }) =>
          inNotebook("Cannot change the database", folder, (notes) => notes.setSchema(id, schema)),
        setCell: ({ folder, id, column, value }) =>
          inNotebook("Cannot change the row", folder, (notes) => notes.setCell(id, column, value)),
        setLink: ({ folder, row, column, other, on }) =>
          inNotebook("Cannot change the link", folder, (notes) => notes.setLink(row, column, other, on)),
        history: ({ folder, id }) => inNotebook("Cannot read the history", folder, (notes) => notes.history(id)),
        restoreChange: ({ folder, id, change }) =>
          inNotebook("Cannot restore this change", folder, (notes) => notes.restoreChange(id, change)),
        search: ({ folder, query }) => inNotebook("Cannot search", folder, (notes) => notes.search(query)),

        openLink: ({ url }) =>
          Effect.try({
            try: () => {
              if (!host.openExternal(webLink(url))) throw new Error(`no app on this ${process.platform === "darwin" ? "Mac" : "computer"} can open it.`);
            },
            catch: (error) => error,
          }).pipe(orEngineError("Cannot open the link")),
        setTitle: ({ title }) => Effect.sync(() => host.setTitle(windowTitle(title))),
        setBackdrop: ({ backdrop }) => Effect.sync(() => host.setBackdrop(backdrop)),
        nextCommand: () => host.nextCommand,
        closeRequested: () => Effect.promise(host.closeRequested),
        closeSeen: () => Effect.sync(host.closeSeen),
        flushed: ({ error }) => Effect.promise(() => host.flushed(error)),
      };
    }),
  );
