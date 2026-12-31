import { Effect, Layer, Queue, Schema } from "effect";
import { Rpc, RpcClient, RpcGroup, RpcServer } from "effect/rpc";
import { RequestId } from "effect/rpc/RpcMessage";
import type * as RpcMessage from "effect/rpc/RpcMessage";
import { ACCENTS, HEX, MODES } from "./theme.ts";

const Percent = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 100 }));
/** The window's own colours. Strength 0 is the plain grey. */
export const Look = Schema.Struct({
  mode: Schema.Literals(MODES),
  colours: Schema.Array(Schema.String.check(Schema.isPattern(HEX))).check(Schema.isMinLength(1), Schema.isMaxLength(3)),
  strength: Percent,
  grain: Percent,
});
export type Look = typeof Look.Type;
/** A project's own colours. The accent is for links, the focus, main buttons and what is on. */
export const Theme = Schema.Struct({ look: Look, accent: Schema.Literals(ACCENTS) });
export type Theme = typeof Theme.Type;
export type Accent = (typeof ACCENTS)[number];
/** Behind the window: nothing, or the blurred desktop under light or dark colours. */
export const Backdrop = Schema.Literals(["none", "light", "dark"]);
export type Backdrop = typeof Backdrop.Type;

/** What the app remembers on this Mac, the same for all projects. */
export const Settings = Schema.Struct({
  /** For the whole app. A look can choose otherwise for the sidebar. */
  theme: Schema.Literals(["system", "light", "dark"]),
  sidebarWidth: Schema.Finite,
  /** An open row's panel. Without it, the panel is as wide as the sidebar. */
  panelWidth: Schema.optionalKey(Schema.Finite),
  sidebarOpen: Schema.Boolean,
});
export type Settings = typeof Settings.Type;

/** A page without its document. */
export const Page = Schema.Struct({
  id: Schema.String,
  parent: Schema.NullOr(Schema.String),
  position: Schema.Finite,
  title: Schema.String,
  icon: Schema.String,
  cover: Schema.NullOr(Schema.String),
  favorite: Schema.Boolean,
  createdAt: Schema.Finite,
  updatedAt: Schema.Finite,
  deletedAt: Schema.NullOr(Schema.Finite),
  /** A folder has no text, cover, columns or values, and is never a favorite. */
  kind: Schema.Literals(["page", "folder"]),
  // Stored JSON: read with `readProps` / `readSchema`. Optional only for UI tests, the engine sends both.
  /** Set when the page is a row of a database. */
  props: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** Set when the page is a database. */
  schema: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
export type Page = typeof Page.Type;
const Pages = Schema.Array(Page);

/** The colours a Select choice can have. */
export const COLOURS = ["grey", "brown", "orange", "yellow", "green", "blue", "purple", "red"] as const;
export const Choice = Schema.Struct({ id: Schema.String, label: Schema.String, colour: Schema.Literals(COLOURS) });
export type Choice = typeof Choice.Type;
/** "title" is the one fixed Name column: its value is the page's title, not in `props`. */
export const Column = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  type: Schema.Literals(["title", "text", "number", "select", "multi", "date", "checkbox", "url", "relation", "formula"]),
  /** Number and Formula columns. Rupees: ₹ with Indian grouping. */
  format: Schema.optionalKey(Schema.Literals(["plain", "rupees"])),
  /** Select and Multi-select. Kept through a change of type, so changing back finds them. */
  choices: Schema.optionalKey(Schema.Array(Choice)),
  /** Link columns: the linked database. The value in `props` is an array of row ids. */
  target: Schema.optionalKey(Schema.String),
  /** Link columns: the name of the other side, which is never stored itself. Null hides it there. */
  back: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** Formula columns: columns by id, `{id}` and `{id}.{id}`. Nothing is stored in `props`. */
  formula: Schema.optionalKey(Schema.String),
});
export type Column = typeof Column.Type;
export const Tab = Schema.Struct({
  /** Per column id, the values a shown row may have: choice ids, or true/false for a Checkbox. */
  filter: Schema.Record(Schema.String, Schema.Array(Schema.Union([Schema.String, Schema.Boolean]))),
  sort: Schema.NullOr(Schema.Struct({ column: Schema.String, desc: Schema.Boolean })),
  /** Board: its Select column. Calendar: its Date column. Null: the first such column. */
  by: Schema.NullOr(Schema.String),
});
export type Tab = typeof Tab.Type;
/** What `schema` holds, without the format number that `writeSchema` adds. */
export const DatabaseSchema = Schema.Struct({
  columns: Schema.Array(Column),
  tabs: Schema.Struct({ table: Tab, board: Tab, calendar: Tab }),
  /** Table column widths in px, by column id, also for the other side of a link. */
  widths: Schema.optionalKey(Schema.Record(Schema.String, Schema.Finite)),
});
export type DatabaseSchema = typeof DatabaseSchema.Type;
/** Dates are YYYY-MM-DD, Select a choice id, Multi-select choice ids. Null empties the cell. */
export const Cell = Schema.Union([Schema.Null, Schema.String, Schema.Finite, Schema.Boolean, Schema.Array(Schema.String)]);
export type Cell = typeof Cell.Type;

/** One entry of a row's history. "lost" is what a change of a column's type took away. */
export const Change = Schema.Struct({
  id: Schema.Finite,
  /** When the entry began: title edits, or notes edits, within ten minutes are one entry. */
  time: Schema.Finite,
  kind: Schema.Literals(["title", "notes", "value", "link", "lost"]),
  /** Made by Restore. */
  restored: Schema.Boolean,
  /** The column as it was then, with only the choices used here. Null for the title and the notes. */
  column: Schema.NullOr(Column),
  /** Null is empty. For a link both are titles: `was` is the row unlinked, `now` the one linked. */
  was: Cell,
  now: Cell,
  /** Whether `restoreChange` would put `was` back as things are now. */
  restorable: Schema.Boolean,
});
export type Change = typeof Change.Type;

/** A project is a notebook, and `folder` is where it is on disk. */
export const Project = Schema.Struct({
  folder: Schema.String,
  name: Schema.String,
  icon: Schema.String,
  /** False when its notes.db is not there, or its disk does not answer. */
  found: Schema.Boolean,
});
export type Project = typeof Project.Type;
const Projects = Schema.Array(Project);

export const Workspace = Schema.Struct({
  /** Null when no project is open. */
  folder: Schema.NullOr(Schema.String),
  pages: Pages,
  /** Open last in this project. It may be gone by now. */
  lastPage: Schema.NullOr(Schema.String),
  /** Plain grey when no project is open. */
  theme: Theme,
  settings: Settings,
  /** In the order they were added, the open one included. */
  projects: Projects,
  /** Where createProject puts a new one unless another is picked. Null: one must be picked. */
  newProjectIn: Schema.NullOr(Schema.String),
  notice: Schema.NullOr(Schema.String),
});
export type Workspace = typeof Workspace.Type;

const Parts = Schema.NullOr(Schema.Tuple([Schema.String, Schema.String, Schema.String]));
/** A match is split as [before, match, after]. Null where that part did not match. */
export const Hit = Schema.Struct({ id: Schema.String, title: Parts, text: Parts });
export type Hit = typeof Hit.Type;

/** Menu bar items the UI carries out. */
export const Command = Schema.Literals([
  "new-page", "search", "toggle-sidebar", "undo", "redo", "new-project", "all-projects",
  // By their place in the list.
  "project-1", "project-2", "project-3", "project-4", "project-5", "project-6", "project-7", "project-8", "project-9",
]);
export type Command = typeof Command.Type;

export class EngineError extends Schema.TaggedError<EngineError>()("EngineError", {
  message: Schema.String,
}) {}

// `folder` is the notebook's on disk: the engine refuses a change meant for another notebook.
const onPage = { folder: Schema.String, id: Schema.String };

export const Api = RpcGroup.make(
  Rpc.make("load", { success: Workspace, error: EngineError }),
  // The next three: null means the user cancelled, and an error leaves the open project open. `unsaved` is
  // why the open page could not be saved, if so; the user must then agree to lose those changes first.
  /** Asks for a folder and opens it. One without notes becomes a new notebook. */
  Rpc.make("chooseFolder", {
    payload: { unsaved: Schema.NullOr(Schema.String) },
    success: Schema.NullOr(Workspace),
    error: EngineError,
  }),
  /** Null also when it is the open one. Never makes a notebook where there is none. */
  Rpc.make("switchProject", {
    payload: { folder: Schema.String, unsaved: Schema.NullOr(Schema.String) },
    success: Schema.NullOr(Workspace),
    error: EngineError,
  }),
  /** Makes its folder inside `parent`: one from pickProjectParent, or null for `newProjectIn`. */
  Rpc.make("createProject", {
    payload: { name: Schema.String, parent: Schema.NullOr(Schema.String), unsaved: Schema.NullOr(Schema.String) },
    success: Schema.NullOr(Workspace),
    error: EngineError,
  }),
  /** Null when cancelled. */
  Rpc.make("pickProjectParent", { success: Schema.NullOr(Schema.String), error: EngineError }),
  /** An empty name goes back to the folder's own. The folder on disk is never renamed. */
  Rpc.make("updateProject", {
    payload: { folder: Schema.String, name: Schema.optionalKey(Schema.String), icon: Schema.optionalKey(Schema.String) },
    success: Projects,
    error: EngineError,
  }),
  /** Read again each time: a folder may have gone, or come back. */
  Rpc.make("listProjects", { success: Projects }),
  /** Leaves the project's files alone. Refused for the open one. */
  Rpc.make("removeProject", { payload: { folder: Schema.String }, success: Projects, error: EngineError }),
  Rpc.make("saveTheme", { payload: { folder: Schema.String, theme: Theme }, error: EngineError }),
  Rpc.make("saveLastPage", { payload: { folder: Schema.String, id: Schema.NullOr(Schema.String) }, error: EngineError }),
  Rpc.make("saveSettings", { payload: Settings, error: EngineError }),

  Rpc.make("openPage", { payload: onPage, success: Schema.String, error: EngineError }),
  /** Returns the new edit time. Never creates a page, so a late save cannot bring one back. */
  Rpc.make("savePage", {
    payload: { ...onPage, title: Schema.String, doc: Schema.String },
    success: Schema.Finite,
    error: EngineError,
  }),
  // The calls below return the whole page list after the change.
  Rpc.make("createPage", {
    payload: { ...onPage, parent: Schema.NullOr(Schema.String) },
    success: Pages,
    error: EngineError,
  }),
  /** `parent` is null or another folder. updatePage (title, icon), movePage and the trash work on it too. */
  Rpc.make("createPageFolder", {
    payload: { ...onPage, parent: Schema.NullOr(Schema.String) },
    success: Pages,
    error: EngineError,
  }),
  Rpc.make("updatePage", {
    payload: {
      ...onPage,
      title: Schema.optionalKey(Schema.String),
      icon: Schema.optionalKey(Schema.String),
      cover: Schema.optionalKey(Schema.NullOr(Schema.String)),
      favorite: Schema.optionalKey(Schema.Boolean),
    },
    success: Pages,
    error: EngineError,
  }),
  /** Puts the page in front of `before`, or last when `before` is null. */
  Rpc.make("movePage", {
    payload: { ...onPage, parent: Schema.NullOr(Schema.String), before: Schema.NullOr(Schema.String) },
    success: Pages,
    error: EngineError,
  }),
  Rpc.make("trashPage", { payload: onPage, success: Pages, error: EngineError }),
  Rpc.make("restorePage", { payload: onPage, success: Pages, error: EngineError }),
  Rpc.make("deletePage", { payload: onPage, success: Pages, error: EngineError }),

  // A page created inside a database (createPage) is one of its rows.
  /** Starts with Name, Status and Date columns and one empty row. */
  Rpc.make("createDatabase", {
    payload: { ...onPage, parent: Schema.NullOr(Schema.String) },
    success: Pages,
    error: EngineError,
  }),
  /** A column whose type changed keeps only the values that fit the new type. */
  Rpc.make("setSchema", { payload: { ...onPage, schema: DatabaseSchema }, success: Pages, error: EngineError }),
  /** The Name column is the title: change it with updatePage. */
  Rpc.make("setCell", {
    payload: { ...onPage, column: Schema.String, value: Cell },
    success: Pages,
    error: EngineError,
  }),

  /** Adds (`on`) or removes one link. `row` is on the main side, whose `column` holds the links. */
  Rpc.make("setLink", {
    payload: { folder: Schema.String, row: Schema.String, column: Schema.String, other: Schema.String, on: Schema.Boolean },
    success: Pages,
    error: EngineError,
  }),

  /** Newest first. Entries that cannot be read are left out. */
  Rpc.make("history", { payload: onPage, success: Schema.Array(Change), error: EngineError }),
  /** Puts back what one entry changed, as a new entry of its own. */
  Rpc.make("restoreChange", { payload: { ...onPage, change: Schema.Finite }, success: Pages, error: EngineError }),

  Rpc.make("search", {
    payload: { folder: Schema.String, query: Schema.String },
    success: Schema.Array(Hit),
    error: EngineError,
  }),
  Rpc.make("openLink", { payload: { url: Schema.String }, error: EngineError }),
  /** The Mac shows it in the Window menu and Mission Control. */
  Rpc.make("setTitle", { payload: { title: Schema.String } }),

  /** Only on a Mac: false when the window stays solid. */
  Rpc.make("setBackdrop", { payload: { backdrop: Backdrop }, success: Schema.Boolean }),

  // Pending until the user picks a menu item.
  Rpc.make("nextCommand", { success: Command }),
  // Pending until the app wants to close. The UI then calls `closeSeen` at once, flushes, and calls
  // `flushed`, which only returns if the user decides to keep editing.
  Rpc.make("closeRequested"),
  Rpc.make("closeSeen"),
  Rpc.make("flushed", { payload: { error: Schema.NullOr(Schema.String) } }),
);

type Handler = (message: any) => void;
type Transport = { send?: (message: any) => unknown; registerHandler?: (handler: Handler) => void };

/** One end of Electrobun's webview bridge. Messages that land before the protocol starts are kept. */
export const makeBridge = () => {
  let transport: Transport = {};
  let early: unknown[] = [];
  let deliver: Handler = (message) => early.push(message);
  return {
    rpc: {
      setTransport(next: Transport) {
        transport = next;
        next.registerHandler?.((message) => deliver(message));
      },
    },
    send: (message: unknown) => Effect.sync(() => void transport.send?.(message)),
    listen(handler: Handler) {
      deliver = handler;
      early.forEach(handler);
      early = [];
    },
  };
};
export type Bridge = ReturnType<typeof makeBridge>;

/** One at a time, in arrival order. */
const pump = <A>(bridge: Bridge, handle: (message: A) => Effect.Effect<void>) =>
  Effect.gen(function* () {
    const inbox = yield* Queue.unbounded<A>();
    bridge.listen((message) => {
      // Anything else would throw in the protocol and stop it for good.
      if (typeof message === "object" && message !== null) Queue.offerUnsafe(inbox, message as A);
    });
    yield* Queue.take(inbox).pipe(Effect.flatMap(handle), Effect.forever, Effect.forkScoped);
  });

// Both ends exchange JSON, so no RpcSerialization is needed.
const codecFor = Schema.toCodecJson as RpcServer.Protocol["Service"]["codecFor"];

/** Random id prefix: a reloaded page that reuses the id of a pending call would stop the server. */
export const makeClient = Effect.suspend(() => {
  const page = Math.random().toString(36).slice(2);
  let count = 0;
  return RpcClient.make(Api, { generateRequestId: () => RequestId(`${page}:${count++}`) });
});

export const clientProtocol = (bridge: Bridge) =>
  Layer.effect(RpcClient.Protocol)(
    RpcClient.Protocol.make((receive) => {
      // Id from the request: a reply can arrive before the client runs, and `receive` buffers for a known id.
      let client = 0;
      return pump<RpcMessage.FromServerEncoded>(bridge, (message) => receive(client, message)).pipe(
        Effect.as({
          send: (id: number, request: RpcMessage.FromClientEncoded) => {
            client = id;
            return bridge.send(request);
          },
          supportsAck: true,
          supportsTransferables: false,
          codecFor,
        }),
      );
    }),
  );

export const serverProtocol = (bridge: Bridge) =>
  Layer.effect(RpcServer.Protocol)(
    RpcServer.Protocol.make((receive) =>
      Effect.gen(function* () {
        const disconnects = yield* Queue.unbounded<number>();
        // A new id prefix means the page was reloaded, so the old page's pending calls are dropped.
        let client = 0;
        let page: string | undefined;
        yield* pump<RpcMessage.FromClientEncoded>(bridge, (message) => {
          if (message._tag === "Request") {
            const sender = String(message.id).split(":")[0]!;
            if (page !== undefined && page !== sender) Queue.offerUnsafe(disconnects, client++);
            page = sender;
          }
          return receive(client, message);
        });
        return {
          disconnects,
          send: (_id: number, response: RpcMessage.FromServerEncoded) => bridge.send(response),
          end: () => Effect.void,
          clientIds: Effect.sync(() => new Set([client])),
          initialMessage: Effect.succeedNone,
          supportsAck: true,
          supportsTransferables: false,
          supportsSpanPropagation: true,
          supportsNotifications: true,
          codecFor,
        };
      }),
    ),
  );
