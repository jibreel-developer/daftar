import { existsSync, lstatSync, readdirSync, realpathSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { Effect, type Scope, ScopedRef } from "effect";
import { Api, type Backdrop, type Command, EngineError, type Theme, type Workspace } from "./api.ts";
import { databaseIn, explain, type Notebook, openNotebook, orEngineError } from "./notebook.ts";
import { PAGE_ICONS } from "./pages.ts";
import { changedTheme, changeProject, folderNameOf, projectName, readProject, readTheme, realOf, setAside } from "./project.ts";
import { readSettings, type Stored, writeSettings } from "./settings.ts";
import { plainLine } from "./text.ts";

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
  const cut = plainLine(title, 120);
  return cut ? `${cut} — Daftar` : "Daftar";
};

/** The folder to make for a new project. Nothing that is there already is ever used, except an empty folder. */
const placeFor = (parent: string, name: string) => {
  // The real one, so that openNotebook also sees an app bundle behind a link.
  const place = join(realpathSync.native(parent), folderNameOf(name));
  const there = lstatSync(place, { throwIfNoEntry: false });
  if (there && !(there.isDirectory() && readdirSync(place).length === 0))
    throw new Error(`${place} already exists. Choose another name or place, or open that folder.`);
  return place;
};

export const handlers = (host: Host) =>
  Api.toLayer(
    Effect.gen(function* () {
      const current = yield* ScopedRef.make<Notebook | null>(() => null);
      let { settings, damaged } = readSettings(host.settingsFile);
      let notice = damaged
        ? "The list of projects could not be read, so it starts empty. Your notes are not touched: open their folders again. The old list is kept beside the new one, in a file that ends in .bak."
        : null;

      const remember = (next: Stored) =>
        Effect.try({
          try: () => {
            settings = next; // Also when writing fails: it still holds until the app quits.
            const aside = damaged && existsSync(host.settingsFile) ? setAside(host.settingsFile) : null;
            try {
              writeSettings(host.settingsFile, next);
            } catch (error) {
              if (aside) renameSync(aside, host.settingsFile); // Else the next start would look like the first one ever.
              throw error;
            }
            damaged = false;
          },
          catch: (error) => error,
        });

      const listed = (folder: string) => settings.projects.find((each) => each.folder === folder);
      const inList = (folder: string): Effect.Effect<Stored["projects"][number], Error> => {
        const project = listed(folder);
        return project ? Effect.succeed(project) : Effect.fail(new Error(`${folder} is not in the list of projects.`));
      };
      const attempt = <A>(work: () => A) => Effect.try({ try: work, catch: (error) => error });
      const rememberProject = (project: Stored["projects"][number]) =>
        Effect.suspend(() => remember({ ...settings, projects: settings.projects.map((each) => (each.folder === project.folder ? project : each)) }));

      /**
       * Before projects there was one theme for the whole app. It goes to the project that was open then, unless that
       * has its own. When it cannot be written it stays in the settings and is tried again the next time.
       */
      const handOver = (folder: string) =>
        Effect.gen(function* () {
          const { old, ...project } = yield* inList(folder);
          if (!old) return;
          yield* attempt(() => changeProject(folder, (saved) => ({ ...old, ...saved })));
          yield* rememberProject(project);
        }).pipe(Effect.ignore);

      const last = settings.folder;
      if (last !== null) {
        // Check the file, not just the folder, so a lost notebook is not replaced by an empty one.
        if (!existsSync(databaseIn(last)))
          notice = `Last notebook not found: ${last}. If you moved it, choose its new folder.`;
        else {
          yield* ScopedRef.set(current, openNotebook(last, false)).pipe(
            Effect.andThen(handOver(last)),
            Effect.catch((error) => Effect.sync(() => void (notice = error.message))),
          );
        }
      }

      /** All at the same time, so one lost disk holds the list up only once. */
      const listProjects = Effect.promise(() =>
        Promise.all(settings.projects.map(async ({ folder, old }) => ({ folder, ...(await readProject(folder, old)) }))),
      );

      /** The colours the page has of a project whose file could not be read. Only what is changed in them may be saved. */
      const guessed = new Map<string, Theme>();

      const workspace = (notebook: Notebook | null) =>
        Effect.gen(function* () {
          const pages = notebook ? yield* notebook.list : [];
          const projects = yield* listProjects;
          const { folder: _, projects: __, ...shown } = settings;
          const open = projects.find((each) => each.folder === notebook?.folder);
          const theme = open ? { look: open.look, accent: open.accent } : readTheme({});
          if (open?.read === false) guessed.set(open.folder, theme);
          else if (open) guessed.delete(open.folder);
          return {
            folder: notebook?.folder ?? null,
            pages,
            lastPage: (notebook && listed(notebook.folder)?.lastPage) ?? null,
            theme,
            settings: shown,
            projects,
            newProjectIn: notebook && dirname(notebook.folder),
            notice,
          } satisfies Workspace;
        });

      /**
       * Opens a project and puts it in the list. When that fails, the one that was open stays open. With a `name` it is
       * a new one, which takes nothing over from a lost project that had the same folder.
       */
      const openProject = (folder: string, { make = true, name }: { make?: boolean; name?: string } = {}) =>
        Effect.gen(function* () {
          yield* ScopedRef.set(current, openNotebook(folder, make));
          const fresh = { folder, lastPage: null };
          const projects = !listed(folder)
            ? [...settings.projects, fresh]
            : settings.projects.map((each) => (each.folder === folder && name !== undefined ? fresh : each));
          const told = (what: string) => Effect.match({ onSuccess: () => null, onFailure: (error: unknown) => `Cannot ${what}: ${explain(error)}` });
          notice = yield* remember({ ...settings, folder, projects }).pipe(told("remember this project"));
          if (name !== undefined) notice ??= yield* attempt(() => changeProject(folder, (saved) => ({ ...saved, name }))).pipe(told("save its name"));
          yield* handOver(folder);
          return yield* workspace(yield* ScopedRef.get(current)).pipe(orEngineError("Cannot read the notebook"));
        });

      const agreed = (unsaved: string | null) =>
        Effect.tryPromise(async () => unsaved === null || (await host.confirmDiscard(unsaved))).pipe(orEngineError("Cannot ask about your changes"));

      /** The place last picked for a new project. Only there may the page ask for a folder, or beside the open project. */
      let picked: string | null = null;

      /** SQLite on macOS gives up on a file for good once it was moved, even if it is put back. */
      const orReopened = <A, E>(notebook: Notebook, use: (notebook: Notebook) => Effect.Effect<A, E>) =>
        use(notebook).pipe(
          Effect.catch((error) =>
            explain(error).includes("disk I/O error") && notebook.inPlace()
              ? Effect.gen(function* () {
                  yield* notebook.unchanged;
                  let reopened: Notebook;
                  yield* ScopedRef.set(
                    current,
                    // Asked when its turn comes: a late error must not undo a switch to another project.
                    Effect.suspend((): Effect.Effect<Notebook, E | EngineError, Scope.Scope> =>
                      ScopedRef.getUnsafe(current)?.folder === notebook.folder ? openNotebook(notebook.folder, false) : Effect.fail(error),
                    ).pipe(Effect.tap((made) => Effect.sync(() => void (reopened = made)))),
                  );
                  return yield* use(reopened!); // Not what is open by now, which may be another project.
                })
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
            const { projects } = settings; // As it is now: it may change while the disk is asked.
            const [real, ...known] = yield* Effect.promise(() => Promise.all([folder, ...projects.map((each) => each.folder)].map(realOf)));
            return yield* openProject(projects[known.indexOf(real!)]?.folder ?? folder);
          }),
        switchProject: ({ folder, unsaved }) =>
          Effect.gen(function* () {
            yield* inList(folder).pipe(orEngineError("Cannot open the project"));
            if ((yield* ScopedRef.get(current))?.folder === folder) return null;
            if (!existsSync(databaseIn(folder)))
              return yield* new EngineError({ message: `Project not found: ${folder}. If you moved it, open its new folder.` });
            if (!(yield* agreed(unsaved))) return null;
            return yield* openProject(folder, { make: false });
          }),
        createProject: ({ name, parent, unsaved }) =>
          Effect.gen(function* () {
            const shown = projectName(name);
            const beside = yield* ScopedRef.get(current);
            const place = attempt(() => {
              if (shown === "") throw new Error("it needs a name.");
              if (parent !== null && parent !== picked) throw new Error("its place was not picked in the folder dialog.");
              const inside = parent ?? (beside && dirname(beside.folder));
              if (inside === null) throw new Error("choose where to put it.");
              return placeFor(inside, shown);
            }).pipe(orEngineError("Cannot create the project"));
            yield* place; // Before the question, as that could be for nothing.
            if (!(yield* agreed(unsaved))) return null;
            return yield* openProject(yield* place, { name: shown }); // Looked at again: the question may have been open for long.
          }),
        pickProjectParent: () =>
          Effect.gen(function* () {
            const before = yield* ScopedRef.get(current);
            const folder = yield* Effect.tryPromise(() => host.pickFolder(before?.folder ?? null));
            if (folder !== null) picked = folder;
            return folder;
          }).pipe(orEngineError("Cannot show the folder dialog")),
        listProjects: () => listProjects,
        updateProject: ({ folder, name, icon }) =>
          Effect.gen(function* () {
            yield* inList(folder);
            if (icon !== undefined && !Object.hasOwn(PAGE_ICONS, icon)) return yield* Effect.fail(new Error("this icon does not exist."));
            yield* attempt(() =>
              changeProject(folder, (saved) => ({
                ...saved,
                ...(name !== undefined && { name: projectName(name) || undefined }), // Left out of the file, so the folder's own name shows.
                ...(icon !== undefined && { icon }),
              })),
            );
            return yield* listProjects;
          }).pipe(orEngineError("Cannot change the project")),
        removeProject: ({ folder }) =>
          Effect.gen(function* () {
            yield* inList(folder);
            if ((yield* ScopedRef.get(current))?.folder === folder)
              return yield* Effect.fail(new Error("it is open. Open another project first."));
            yield* handOver(folder); // If it can: the list was the only place that had it.
            yield* remember({
              ...settings,
              folder: settings.folder === folder ? null : settings.folder,
              projects: settings.projects.filter((each) => each.folder !== folder),
            });
            return yield* listProjects;
          }).pipe(orEngineError("Cannot remove the project")),
        saveTheme: ({ folder, theme }) =>
          Effect.gen(function* () {
            const { old, ...project } = yield* inList(folder);
            const shown = guessed.get(folder);
            yield* attempt(() =>
              changeProject(folder, (saved) => ({ ...saved, ...(shown ? changedTheme(readTheme({ ...old, ...saved }), shown, theme) : theme) })),
            );
            if (shown) guessed.set(folder, theme);
            // These colours are newer than the ones still waiting for the file, which has them now, whatever happens to the list.
            if (old) yield* Effect.ignore(rememberProject(project));
          }).pipe(orEngineError("Cannot save the theme")),
        saveLastPage: ({ folder, id }) =>
          inList(folder).pipe(
            Effect.flatMap((project) => rememberProject({ ...project, lastPage: id })),
            orEngineError("Cannot remember this page"),
          ),
        saveSettings: (next) =>
          // Not over the old ones: a setting that is left out goes away.
          Effect.suspend(() => remember({ folder: settings.folder, projects: settings.projects, ...next })).pipe(orEngineError("Cannot remember this setting")),

        openPage: ({ folder, id }) => inNotebook("Cannot open the page", folder, (notes) => notes.open(id)),
        savePage: ({ folder, id, title, doc }) => inNotebook("Not saved", folder, (notes) => notes.save(id, title, doc)),
        createPage: ({ folder, id, parent }) =>
          inNotebook("Cannot add a page", folder, (notes) => notes.create(id, parent)),
        createPageFolder: ({ folder, id, parent }) =>
          inNotebook("Cannot add a folder", folder, (notes) => notes.createFolder(id, parent)),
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
