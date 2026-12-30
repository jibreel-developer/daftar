import { Component, type ReactNode, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Page } from "../api.ts";
import { ancestorsOf, COVERS, type Cover, isAlive, PAGE_ICONS, pageById } from "../pages.ts";
import { PANEL } from "../sidebar.ts";
import { cn } from "./cn.ts";
import { PropList } from "./database/Cells.tsx";
import { schemaOf, shownColumns } from "./database/data.ts";
import { DatabasePage, rowsInView } from "./database/Database.tsx";
import { History, lastEdited, useMinutes } from "./database/History.tsx";
import { Editor } from "./editor/Editor.tsx";
import { Icon } from "./icons.tsx";
import { shown } from "./keys.ts";
import { messageOf } from "./saver.ts";
import {
  changePage,
  changeSettings,
  databaseOf,
  isDatabase,
  newPage,
  openPage,
  openRow,
  type OpenPage,
  pageFailed,
  retrySave,
  set,
  sidebarShown,
  titleOf,
  toggleSidebar,
  trashPage,
  useStore,
} from "./store.ts";
import { Grip } from "./Sidebar.tsx";
import { Title, title } from "./Title.tsx";
import { Button, IconButton } from "./ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./ui/menu.tsx";
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "./ui/popover.tsx";

function Edited({ time }: { time: number }) {
  useMinutes();
  return <p className="edited">Last edited {lastEdited(time)}</p>;
}

const CannotShow = ({ why }: { why: string | null }) => (
  <p role="alert" className="mt-5">
    Daftar cannot show this page, so it was left unchanged. {why}
  </p>
);

/** Keeps an error while drawing a page inside the page, so the sidebar still works. */
class Guard extends Component<{ children: ReactNode }, { error: unknown }> {
  override state = { error: null };
  static getDerivedStateFromError = (error: unknown) => ({ error: error ?? "Unknown error" });
  override componentDidCatch(error: unknown) {
    void pageFailed(error);
  }
  override render() {
    if (this.state.error === null) return this.props.children;
    return (
      <div id="view">
        <div className="page">
          <CannotShow why={messageOf(this.state.error)} />
        </div>
      </div>
    );
  }
}

const focusText = () => document.querySelector<HTMLElement>(".tiptap")?.focus();

/** The open page's own parts: title, last edit and its text. */
function PageBody({ page, open }: { page: Page; open: OpenPage }) {
  return (
    <>
      <Title editable={open.doc !== null} onEnter={focusText} />
      <Edited time={page.updatedAt} />
      {open.doc ? <Editor doc={open.doc} /> : <CannotShow why={open.problem} />}
    </>
  );
}

const ROW_VIEWS = [["details", "Details"], ["history", "History"]] as const;

/** What an open row shows. It looks and works like the views of a database, which may be on screen beside it. */
function RowSwitch({ view }: { view: (typeof ROW_VIEWS)[number][0] }) {
  const choose = (next: typeof view) => {
    document.getElementById(`tab-${next}`)?.focus(); // First: a field that is hidden with the focus in it would not save.
    set({ rowView: next });
  };
  return (
    <div
      role="tablist"
      aria-label="Row"
      onKeyDown={(event) => {
        const at = ROW_VIEWS.findIndex(([each]) => each === view);
        const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: ROW_VIEWS.length - 1 }[event.key];
        if (to === undefined) return;
        event.preventDefault();
        choose(ROW_VIEWS[(to + ROW_VIEWS.length) % ROW_VIEWS.length]![0]);
      }}
    >
      {ROW_VIEWS.map(([each, label]) => (
        <button
          key={each}
          type="button"
          role="tab"
          className="tab"
          id={`tab-${each}`}
          aria-controls={`row-${each}`}
          aria-selected={view === each}
          tabIndex={view === each ? 0 : -1}
          onClick={() => choose(each)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** A database row in cards, the same in the panel and as a full page: its title, its properties, its text. Or its history. */
function RowBody({ row, database, open }: { row: Page; database: Page; open: OpenPage }) {
  const pages = useStore((state) => state.pages);
  const view = useStore((state) => state.rowView);
  const schema = schemaOf(database);
  return (
    <div className="page details">
      <RowSwitch view={view} />
      {/* Only hidden, never taken away: the editor keeps its undo list and its place. */}
      <div role="tabpanel" id="row-details" aria-labelledby="tab-details" hidden={view !== "details"}>
        <header className="sheet">
          <p className="of">
            <Icon name={database.icon} />
            <span className="cut">{titleOf(database)}</span>
          </p>
          <Title editable={open.doc !== null} onEnter={focusText} />
          <Edited time={row.updatedAt} />
        </header>
        {schema && schema !== "unreadable" && <PropList row={row} columns={shownColumns(pages, database.id, schema)} />}
        <section className="sheet notes" aria-labelledby="notes">
          <h2 id="notes" onMouseDown={(event) => event.preventDefault()} onClick={focusText}>
            Notes
          </h2>
          {open.doc ? <Editor doc={open.doc} /> : <CannotShow why={open.problem} />}
        </section>
      </div>
      <div role="tabpanel" id="row-history" aria-labelledby="tab-history" tabIndex={0} hidden={view !== "history"}>
        {view === "history" && <History row={row} database={database} />}
      </div>
    </div>
  );
}
const openOf = (state: { open: OpenPage | null }) => state.open;

export function PageView({ inert: covered }: { inert: boolean }) {
  const open = useStore(openOf);
  const folder = useStore((state) => state.folder);
  const inert = useStore((state) => state.locked === "all") || covered;
  const arriving = useStore((state) => state.locked && !state.open); // Another project's page is on its way.
  const pages = useStore((state) => state.pages);
  const panel = useStore((state) => state.panel && !state.narrow);
  const page = open && pageById(pages, open.id);
  // A row opened from its database shows in a panel, with the database still on the left.
  const parent = databaseOf(page);
  const database = panel ? parent : null;
  const main = database ?? page;
  return (
    <>
    <main id="col" inert={inert}>
      <Bar page={main ?? null} />
      <Alerts />
      {main && page && open ? (
        <Guard key={isDatabase(main) ? `${folder}\n${main.id}` : open.opened}>
          <div id="view">
            {main.cover && Object.hasOwn(COVERS, main.cover) && <CoverStrip page={main} cover={main.cover as Cover} />}
            {isDatabase(main) ? (
              <DatabasePage page={main} icon={<IconPicker page={main} />} />
            ) : parent ? (
              <RowBody row={page} database={parent} open={open} />
            ) : (
              <div className="page">
                <IconPicker page={page} />
                <PageBody page={page} open={open} />
              </div>
            )}
          </div>
        </Guard>
      ) : (
        <div id="view" hidden={arriving}>
          <div className="nil pt-[20vh]">
            <p className="mb-3">{pages.some((each) => each.kind === "page" && isAlive(pages, each)) ? "No page is open." : "No pages yet"}</p>
            <Button variant="primary" onClick={() => newPage()}>
              <Icon name="plus" />
              New page
            </Button>
          </div>
        </div>
      )}
    </main>
    {database && page && open && <RowPanel row={page} database={database} open={open} inert={inert} />}
    </>
  );
}

function RowPanel({ row, database, open, inert }: { row: Page; database: Page; open: OpenPage; inert: boolean }) {
  const pages = useStore((state) => state.pages);
  const today = useStore((state) => state.today);
  const rows = rowsInView(pages, database, today);
  const at = rows.findIndex((each) => each.id === row.id);
  const step = (by: number) => {
    const next = rows[at + by];
    if (next) void openRow(next.id);
  };
  return (
    <Panel inert={inert}>
      <div className="bar electrobun-webkit-app-region-drag">
        <IconButton icon="up" label="Previous row" className={NO_DRAG} disabled={at <= 0} onClick={() => step(-1)} />
        <IconButton icon="down" label="Next row" className={NO_DRAG} disabled={at < 0 || at >= rows.length - 1} onClick={() => step(1)} />
        {at >= 0 && (
          <span className="n">
            {at + 1} of {rows.length}
          </span>
        )}
        <span className="sp" />
        <PageMenu page={row} />
        <IconButton icon="full" label="Open as full page" className={NO_DRAG} onClick={() => openPage(row.id)} />
        <IconButton icon="x" label="Close" className={NO_DRAG} onClick={() => openPage(database.id)} />
      </div>
      <div className="scroll">
        <Guard key={open.opened}>
          <RowBody row={row} database={database} open={open} />
        </Guard>
      </div>
    </Panel>
  );
}

/** Only this is drawn again while its edge is dragged, not the row in it. */
function Panel({ inert, children }: { inert: boolean; children: ReactNode }) {
  const chosen = useStore((state) => state.settings.panelWidth ?? state.settings.sidebarWidth);
  const [held, hold] = useState<number | null>(null);
  const width = held ?? chosen;
  const panel = useRef<HTMLElement>(null);
  /** With what the page beside it can give away. */
  const room = () => {
    const page = document.getElementById("col")!;
    return panel.current!.offsetWidth + page.offsetWidth - Number.parseFloat(getComputedStyle(page).minWidth);
  };
  return (
    <aside ref={panel} id="panel" aria-label="Row details" inert={inert} style={{ width }}>
      {children}
      <Grip left label="Row details width" limits={PANEL} width={width} room={room} hold={hold} keep={(next) => void changeSettings({ panelWidth: next })} />
    </aside>
  );
}

function Bar({ page }: { page: Page | null }) {
  const pages = useStore((state) => state.pages);
  // A title of another page that is not on disk yet counts too.
  const busy = useStore((state) => state.status === "saving" || state.renaming === "saving");
  const failed = useStore((state) => typeof state.status === "object" || typeof state.renaming === "object");
  const sidebar = useStore(sidebarShown);
  const path = page ? ancestorsOf(pages, page).reverse() : [];
  return (
    <div className="bar electrobun-webkit-app-region-drag" id="bar">
      {!sidebar && <IconButton id="openside" icon="side" label="Show sidebar" title={`Show sidebar (${shown("⌘\\")})`} className={NO_DRAG} onClick={() => toggleSidebar(true)} />}
      <nav id="crumbs" aria-label="Breadcrumb">
        {page && (
          <ol>
            {path.map((each) => (
              <li key={each.id}>
                <button type="button" className={cn("c", NO_DRAG)} title={titleOf(each)} onClick={() => openPage(each.id)}>
                  <Icon name={each.icon} />
                  <span className="cut">{titleOf(each)}</span>
                </button>
                <Icon name="right" className="sl" />
              </li>
            ))}
            <li aria-current="page">
              <span className="c" title={titleOf(page)}>
                <Icon name={page.icon} />
                <span className="cut">{titleOf(page)}</span>
              </span>
            </li>
          </ol>
        )}
      </nav>
      {page && (
        <>
          <span id="saved" className={cn(failed && "failed")}>
            {failed ? "Not saved" : busy ? "Saving…" : "Saved"}
          </span>
          <IconButton
            icon="star"
            label="Favorite"
            title={page.favorite ? "Remove from favorites" : "Add to favorites"}
            aria-pressed={page.favorite}
            className={cn("star", page.favorite && "on", NO_DRAG)}
            onClick={() => changePage(page.id, { favorite: !page.favorite })}
          />
          <PageMenu page={page} />
        </>
      )}
    </div>
  );
}
const NO_DRAG = "electrobun-webkit-app-region-no-drag";

const selectDbTitle = () => {
  const field = document.querySelector<HTMLElement>(".dbp h1 [role=textbox]");
  field?.focus();
  if (field) getSelection()?.selectAllChildren(field);
};

const selectTitle = () => {
  flushSync(() => set({ rowView: "details" })); // Hidden behind the row's history, it could not take the focus.
  title.selectAll();
};

function PageMenu({ page }: { page: Page }) {
  const row = databaseOf(page) !== null;
  // What to do once the menu has closed, instead of giving the focus back to its button.
  const then = useRef<(() => void) | null>(null);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton icon="dots" label={row ? "Row menu" : "Page menu"} className={NO_DRAG} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          if (!then.current) return;
          event.preventDefault();
          then.current();
          then.current = null;
        }}
      >
        <DropdownMenuGroup>
          <DropdownMenuItem icon="pencil" onSelect={() => (then.current = isDatabase(page) ? selectDbTitle : selectTitle)}>
            Rename
          </DropdownMenuItem>
          {!row && (
            <>
              <DropdownMenuItem icon="image" onSelect={() => (then.current = () => document.querySelector<HTMLElement>(".pico")?.click())}>
                Change icon
              </DropdownMenuItem>
              <DropdownMenuItem icon="cover" onSelect={() => changePage(page.id, { cover: page.cover ? null : "green" })}>
                {page.cover ? "Remove cover" : "Add cover"}
              </DropdownMenuItem>
            </>
          )}
          {!row && !isDatabase(page) && (
            <DropdownMenuItem icon="plus" onSelect={() => ((then.current = () => {}), newPage(page.id))}>
              Add a page inside
            </DropdownMenuItem>
          )}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem icon="trash" danger onSelect={() => trashPage(page.id)}>
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Problems stay on screen until they are solved or put away. */
function Alerts() {
  const status = useStore((state) => state.status);
  const notice = useStore((state) => state.notice);
  return (
    <>
      {typeof status === "object" && (
        <div role="alert" className="alert">
          <p>{status.error}</p>
          <Button onClick={() => retrySave()}>Retry</Button>
        </div>
      )}
      {notice && (
        <div role="alert" className="alert">
          <p>{notice}</p>
          <IconButton icon="x" label="Close message" onClick={() => set({ notice: null })} />
        </div>
      )}
    </>
  );
}

function CoverStrip({ page, cover }: { page: Page; cover: Cover }) {
  return (
    <div className="cover" style={{ background: COVERS[cover].color }}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="plain">Change cover</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" aria-label="Cover">
          <DropdownMenuRadioGroup value={cover} onValueChange={(next) => changePage(page.id, { cover: next })}>
            {Object.entries(COVERS).map(([key, { label, color }]) => (
              <DropdownMenuRadioItem key={key} value={key} swatch={color}>
                {label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem icon="x" onSelect={() => changePage(page.id, { cover: null })}>
            Remove cover
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function IconPicker({ page }: { page: Page }) {
  const move = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const buttons = [...event.currentTarget.querySelectorAll("button")];
    const by = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 6, ArrowUp: -6 }[event.key];
    if (!by) return;
    event.preventDefault();
    buttons[buttons.indexOf(document.activeElement as HTMLButtonElement) + by]?.focus();
  };
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="pico" aria-label="Change page icon" title="Change icon">
          <Icon name={page.icon} />
        </button>
      </PopoverTrigger>
      <PopoverContent aria-label="Page icon">
        <div className="icons" onKeyDown={move}>
          {Object.entries(PAGE_ICONS).map(([icon, label]) => (
            <PopoverClose key={icon} asChild>
              <button
                type="button"
                aria-label={label}
                title={label}
                aria-pressed={page.icon === icon}
                onClick={() => changePage(page.id, { icon })}
              >
                <Icon name={icon} />
              </button>
            </PopoverClose>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
