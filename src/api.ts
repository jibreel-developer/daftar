import { Effect, Layer, Queue, Schema } from "effect";
import { Rpc, RpcClient, RpcGroup, RpcServer } from "effect/rpc";
import { RequestId } from "effect/rpc/RpcMessage";
import type * as RpcMessage from "effect/rpc/RpcMessage";
import { ACCENTS, HEX, MODES } from "./theme.ts";

const Percent = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 100 }));
/** The window's own colours: a gradient of one to three over a light or dark ground. Strength 0 is the plain grey. */
export const Look = Schema.Struct({
  mode: Schema.Literals(MODES),
  colours: Schema.Array(Schema.String.check(Schema.isPattern(HEX))).check(Schema.isMinLength(1), Schema.isMaxLength(3)),
  strength: Percent,
  grain: Percent,
});
export type Look = typeof Look.Type;
export type Accent = (typeof ACCENTS)[number];
/** What shows behind the window: nothing, or the blurred desktop, made for light or for dark colours over it. */
export const Backdrop = Schema.Literals(["none", "light", "dark"]);
export type Backdrop = typeof Backdrop.Type;

/** What the app remembers on this Mac. It is not part of the notebook. */
export const Settings = Schema.Struct({
  look: Look,
  /** For links, the focus, main buttons and what is on. */
  accent: Schema.Literals(ACCENTS),
  /** Light or dark, for the whole app. A look can choose otherwise for the sidebar. */
  theme: Schema.Literals(["system", "light", "dark"]),
  sidebarWidth: Schema.Finite,
  sidebarOpen: Schema.Boolean,
  lastPage: Schema.NullOr(Schema.String),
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
  // The JSON text as stored. Read it with `readProps` / `readSchema`, which never throw.
  // Optional only so pages built by hand (UI tests) stay valid; the engine always sends both.
  /** A row's values, when the page is a row of a database. */
  props: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** The columns and tab settings, when the page is a database. */
  schema: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
export type Page = typeof Page.Type;
const Pages = Schema.Array(Page);

/** The fixed colours a Select choice can have. The view maps each to its light and dark pair. */
export const COLOURS = ["grey", "brown", "orange", "yellow", "green", "blue", "purple", "red"] as const;
export const Choice = Schema.Struct({ id: Schema.String, label: Schema.String, colour: Schema.Literals(COLOURS) });
export type Choice = typeof Choice.Type;
/** "title" is the one fixed Name column: its value is the row page's title, not in `props`. */
export const Column = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  type: Schema.Literals(["title", "text", "number", "select", "multi", "date", "checkbox", "url", "relation", "formula"]),
  /** Number and Formula columns. Rupees shows ₹ with Indian grouping. */
  format: Schema.optionalKey(Schema.Literals(["plain", "rupees"])),
  /** Select and Multi-select columns. Kept through a change of type, so changing back finds them. */
  choices: Schema.optionalKey(Schema.Array(Choice)),
  /** Link ("relation") columns: the database whose rows are linked. The value in `props` is an array of row ids. */
  target: Schema.optionalKey(Schema.String),
  /** Link columns: the name of the other side, which is worked out and never stored. Null hides it there. */
  back: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** Formula columns: the formula with columns by id, `{id}` and `{id}.{id}`. Nothing is stored in `props`. */
  formula: Schema.optionalKey(Schema.String),
});
export type Column = typeof Column.Type;
export const Tab = Schema.Struct({
  /** Per column id, the values a row may have to be shown: choice ids, or true/false for a Checkbox. */
  filter: Schema.Record(Schema.String, Schema.Array(Schema.Union([Schema.String, Schema.Boolean]))),
  sort: Schema.NullOr(Schema.Struct({ column: Schema.String, desc: Schema.Boolean })),
  /** Board: the Select column it groups by. Calendar: its Date column. Null: the first such column. */
  by: Schema.NullOr(Schema.String),
});
export type Tab = typeof Tab.Type;
/** What a database page keeps in `schema`, without the format number that `writeSchema` adds. */
export const DatabaseSchema = Schema.Struct({
  columns: Schema.Array(Column),
  tabs: Schema.Struct({ table: Tab, board: Tab, calendar: Tab }),
});
export type DatabaseSchema = typeof DatabaseSchema.Type;
/**
 * One cell: text, URL and Date (YYYY-MM-DD) are strings, Select a choice id, Multi-select choice ids.
 * Null empties it.
 */
export const Cell = Schema.Union([Schema.Null, Schema.String, Schema.Finite, Schema.Boolean, Schema.Array(Schema.String)]);
export type Cell = typeof Cell.Type;

/** One entry of a row's history. "lost" is what a change of a column's type took away. */
export const Change = Schema.Struct({
  id: Schema.Finite,
  /** When the entry began: edits of the title, and of the notes, within ten minutes are one entry. */
  time: Schema.Finite,
  kind: Schema.Literals(["title", "notes", "value", "link", "lost"]),
  /** Made by Restore. */
  restored: Schema.Boolean,
  /** The column as it was then, with only the choices this entry uses. Null for the title and the notes. */
  column: Schema.NullOr(Column),
  /** Null is empty. For a link both are titles: `was` is the row it was taken away from, `now` the one it was added to. */
  was: Cell,
  now: Cell,
  /** Whether `restoreChange` would put `was` back as things are now. */
  restorable: Schema.Boolean,
});
export type Change = typeof Change.Type;

export const Workspace = Schema.Struct({
  folder: Schema.NullOr(Schema.String),
  pages: Pages,
  settings: Settings,
  notice: Schema.NullOr(Schema.String),
});
export type Workspace = typeof Workspace.Type;

const Parts = Schema.NullOr(Schema.Tuple([Schema.String, Schema.String, Schema.String]));
/** Each match is split as [before, match, after]. Null where that part of the page did not match. */
export const Hit = Schema.Struct({ id: Schema.String, title: Parts, text: Parts });
export type Hit = typeof Hit.Type;

/** Menu bar items the UI carries out. */
export const Command = Schema.Literals(["new-page", "search", "toggle-sidebar", "undo", "redo"]);
export type Command = typeof Command.Type;

export class EngineError extends Schema.TaggedError<EngineError>()("EngineError", {
  message: Schema.String,
}) {}

// `folder` lets the engine refuse a change that was meant for a different notebook.
const onPage = { folder: Schema.String, id: Schema.String };

export const Api = RpcGroup.make(
  Rpc.make("load", { success: Workspace, error: EngineError }),
  // Null means the user cancelled and nothing changed. `unsaved` is why the open page could not
  // be saved, if it could not; the user must then agree to lose those changes first.
  Rpc.make("chooseFolder", {
    payload: { unsaved: Schema.NullOr(Schema.String) },
    success: Schema.NullOr(Workspace),
    error: EngineError,
  }),
  Rpc.make("saveSettings", { payload: Settings, error: EngineError }),

  Rpc.make("openPage", { payload: onPage, success: Schema.String, error: EngineError }),
  /** Returns the new edit time. Never creates a page, so a late save cannot bring one back. */
  Rpc.make("savePage", {
    payload: { ...onPage, title: Schema.String, doc: Schema.String },
    success: Schema.Finite,
    error: EngineError,
  }),
  // The calls below return the whole page list as it is after the change.
  Rpc.make("createPage", {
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
  /** Puts the page under `parent`, in front of `before`, or last when `before` is null. */
  Rpc.make("movePage", {
    payload: { ...onPage, parent: Schema.NullOr(Schema.String), before: Schema.NullOr(Schema.String) },
    success: Pages,
    error: EngineError,
  }),
  Rpc.make("trashPage", { payload: onPage, success: Pages, error: EngineError }),
  Rpc.make("restorePage", { payload: onPage, success: Pages, error: EngineError }),
  Rpc.make("deletePage", { payload: onPage, success: Pages, error: EngineError }),

  // Databases. A page created inside a database (createPage) is one of its rows.
  /** Name, Status and Date columns and one empty row. */
  Rpc.make("createDatabase", {
    payload: { ...onPage, parent: Schema.NullOr(Schema.String) },
    success: Pages,
    error: EngineError,
  }),
  /** Every column and tab change. A column whose type changed keeps only the values that fit the new type. */
  Rpc.make("setSchema", { payload: { ...onPage, schema: DatabaseSchema }, success: Pages, error: EngineError }),
  /** One cell of a row. The Name column is the title: change it with updatePage. */
  Rpc.make("setCell", {
    payload: { ...onPage, column: Schema.String, value: Cell },
    success: Pages,
    error: EngineError,
  }),

  /**
   * Adds (`on`) or removes one link. `row` is on the main side, the one whose `column` holds the links;
   * `other` is the linked row. The rest of the list is left as it is.
   */
  Rpc.make("setLink", {
    payload: { folder: Schema.String, row: Schema.String, column: Schema.String, other: Schema.String, on: Schema.Boolean },
    success: Pages,
    error: EngineError,
  }),

  /** A row's history, newest first. Entries that cannot be read are left out. */
  Rpc.make("history", { payload: onPage, success: Schema.Array(Change), error: EngineError }),
  /** Puts back what one entry of the row's history changed. That is a new entry of its own. */
  Rpc.make("restoreChange", { payload: { ...onPage, change: Schema.Finite }, success: Pages, error: EngineError }),

  Rpc.make("search", {
    payload: { folder: Schema.String, query: Schema.String },
    success: Schema.Array(Hit),
    error: EngineError,
  }),
  Rpc.make("openLink", { payload: { url: Schema.String }, error: EngineError }),
  /** The window's own title, which the Mac shows in the Window menu and Mission Control. */
  Rpc.make("setTitle", { payload: { title: Schema.String } }),

  /** Only on a Mac: false when the window stays solid. */
  Rpc.make("setBackdrop", { payload: { backdrop: Backdrop }, success: Schema.Boolean }),

  // Stays pending until the user picks a menu item.
  Rpc.make("nextCommand", { success: Command }),
  // Stays pending until the app wants to close. The UI then calls `closeSeen` at once, flushes, and
  // calls `flushed`, which only returns if the user decides to keep editing.
  Rpc.make("closeRequested"),
  Rpc.make("closeSeen"),
  Rpc.make("flushed", { payload: { error: Schema.NullOr(Schema.String) } }),
);

type Handler = (message: any) => void;
type Transport = { send?: (message: any) => unknown; registerHandler?: (handler: Handler) => void };

/**
 * One end of Electrobun's webview bridge. `rpc` goes to BrowserWindow or Electroview, which
 * calls setTransport. Messages that land before the protocol starts are kept, not dropped.
 */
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

/** Hands bridge messages to `handle` one at a time, in arrival order. */
const pump = <A>(bridge: Bridge, handle: (message: A) => Effect.Effect<void>) =>
  Effect.gen(function* () {
    const inbox = yield* Queue.unbounded<A>();
    bridge.listen((message) => {
      // Anything else would throw in the protocol and stop it for good.
      if (typeof message === "object" && message !== null) Queue.offerUnsafe(inbox, message as A);
    });
    yield* Queue.take(inbox).pipe(Effect.flatMap(handle), Effect.forever, Effect.forkScoped);
  });

// Both ends exchange JSON, so the JSON codec is enough and no RpcSerialization is needed.
const codecFor = Schema.toCodecJson as RpcServer.Protocol["Service"]["codecFor"];

/**
 * Request ids carry a random page prefix. With Effect's default ids (0, 1, ...) a reloaded page
 * would reuse the id of a call its predecessor left pending, and that stops the server.
 */
export const makeClient = Effect.suspend(() => {
  const page = Math.random().toString(36).slice(2);
  let count = 0;
  return RpcClient.make(Api, { generateRequestId: () => RequestId(`${page}:${count++}`) });
});

export const clientProtocol = (bridge: Bridge) =>
  Layer.effect(RpcClient.Protocol)(
    RpcClient.Protocol.make((receive) => {
      // One client per bridge. Its id comes from the request, because a reply can arrive before
      // the client is listed as running; `receive` buffers for a known id.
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
        // The bridge has one page at a time. A new id prefix means it was reloaded, so the calls
        // the old page left pending are dropped.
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
