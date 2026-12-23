import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { type Choice, COLOURS, type Column, type DatabaseSchema, type Page, type Tab } from "../../api.ts";
import { cn } from "../cn.ts";
import { isIme } from "../ime.ts";
import { Icon } from "../icons.tsx";
import { deleteColumn, editSchema, livePage, openPage, openRow, renamePage, titleOf, useStore } from "../store.ts";
import { IconButton } from "../ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../ui/menu.tsx";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "../ui/popover.tsx";
import { CellEditor, isWorkedOut, Pill, TYPES } from "./Cells.tsx";
import { byColumn, cellOf, columnIn, filtersOf, numberText, schemaOf, shownRows, total } from "./data.ts";
import { addRow, Board, Calendar } from "./Views.tsx";

export type View = "table" | "board" | "calendar";
export const VIEWS: [View, string, "table" | "board" | "cal"][] = [
  ["table", "Table", "table"],
  ["board", "Board", "board"],
  ["calendar", "Calendar", "cal"],
];
/** The tab each database shows, and what Search rows holds: for this session only, never saved. */
const tabs = new Map<string, View>();
const searches = new Map<string, string>();
export const tabOf = (database: string) => tabs.get(database) ?? "table";
/** Opens a database on one of its tabs. */
export const openDatabase = (id: string, view: View) => {
  tabs.set(id, view);
  return openPage(id);
};

/** The rows in the order the database's current tab shows them. */
export const rowsInView = (pages: readonly Page[], database: Page) => {
  const schema = schemaOf(database);
  return schema && schema !== "unreadable" ? shownRows(pages, database.id, schema, schema.tabs[tabOf(database.id)], searches.get(database.id)) : [];
};

const focusTitleOf = (row: string) =>
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`#db tr[data-row="${row}"] td.nm input`)?.focus());
const focusSoon = (selector: string) => requestAnimationFrame(() => document.querySelector<HTMLElement>(selector)?.focus());

/** Changes one tab's settings as saved when the change gets its turn. */
const editTab = (database: string, view: View, change: (tab: Tab) => Partial<Tab>) =>
  editSchema(database, (now) => ({ ...now, tabs: { ...now.tabs, [view]: { ...now.tabs[view], ...change(now.tabs[view]) } } }));

/** A database: icon, title, tabs and the current tab. `icon` is the page's icon picker. */
export function DatabasePage({ page, icon }: { page: Page; icon: ReactNode }) {
  const schema = schemaOf(page);
  const pages = useStore((state) => state.pages);
  const [view, setView] = useState(() => tabOf(page.id));
  /** Null: the search field is closed. */
  const [query, setQueryState] = useState<string | null>(() => searches.get(page.id) ?? null);
  const setQuery = (next: string | null) => {
    if (next === null) searches.delete(page.id);
    else searches.set(page.id, next);
    setQueryState(next);
  };
  const choose = (next: View) => {
    tabs.set(page.id, next);
    setView(next);
    document.getElementById(`tab-${next}`)?.focus();
  };
  const readable = schema !== "unreadable" && schema !== null;
  const shown = readable ? schema.tabs[view] : null;
  const rows = useMemo(() => (shown ? shownRows(pages, page.id, schema as DatabaseSchema, shown, query ?? "") : []), [pages, page.id, schema, shown, query]);
  if (!readable)
    return (
      <div className="dbp">
        {icon}
        <DbTitle page={page} />
        <p role="alert" className="mt-5">
          Daftar cannot show this database, so it was left unchanged.
        </p>
      </div>
    );
  const tab = schema.tabs[view]; // The same object as `shown` above, by the schema cache.
  const filters = filtersOf(schema, tab);
  const sorted = view === "calendar" ? null : columnIn(schema, tab.sort?.column);
  const narrowed = filters.length > 0 || !!query?.trim();
  const clearFilters = (sort: boolean) => {
    setQuery(null);
    void editTab(page.id, view, () => ({ filter: {}, ...(sort && { sort: null }) }));
    focusSoon("#db-filter");
  };
  /** A new row: search is cleared and the filter's values are given, so it stays in sight. */
  const add = async (open: boolean) => {
    setQuery(null);
    const row = await addRow(page.id, view);
    if (row) void (open ? openRow(row, "title") : focusTitleOf(row));
  };
  return (
    <div className="dbp">
      {icon}
      <DbTitle page={page} />
      <div id="dbbar">
        <div className="tabs">
          <div
            role="tablist"
            aria-label="Views"
            onKeyDown={(event) => {
              const at = VIEWS.findIndex(([each]) => each === view);
              const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: VIEWS.length - 1 }[event.key];
              if (to === undefined) return;
              event.preventDefault();
              choose(VIEWS[(to + VIEWS.length) % VIEWS.length]![0]);
            }}
          >
            {VIEWS.map(([each, label, icon]) => (
              <button
                key={each}
                type="button"
                role="tab"
                id={`tab-${each}`}
                title={label}
                aria-controls="db"
                aria-selected={view === each}
                tabIndex={view === each ? 0 : -1}
                onClick={() => choose(each)}
              >
                <Icon name={icon} />
                <span>{label}</span>
              </button>
            ))}
          </div>
          {view !== "table" && <ByMenu database={page.id} schema={schema} view={view} />}
          <span className="sp" />
          {query !== null && (
            <input
              id="db-q"
              aria-label="Search rows"
              placeholder="Search rows"
              spellCheck={false}
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              onBlur={(event) => {
                if (!event.currentTarget.value) setQuery(null);
              }}
              onKeyDown={(event) => {
                if (isIme(event.nativeEvent) || event.key !== "Escape") return;
                event.preventDefault();
                event.stopPropagation();
                setQuery(null);
                focusSoon("#db-s");
              }}
            />
          )}
          <FilterButton database={page.id} schema={schema} view={view} on={filters.length > 0} />
          {view !== "calendar" && <SortMenu database={page.id} schema={schema} view={view} />}
          {query === null && <IconButton id="db-s" icon="search" label="Search rows" onClick={() => setQuery("")} />}
          <button
            type="button"
            className="btn pri"
            title="New"
            onClick={() => void add(true)}
          >
            <Icon name="plus" />
            <span>New</span>
          </button>
        </div>
        {(filters.length > 0 || sorted) && (
          <div className="active">
            {filters.map(([column, ticked]) => (
              <span key={column.id}>
                {column.name || "Untitled"}:{" "}
                {column.type === "checkbox"
                  ? [true, false].filter((each) => ticked.includes(each)).map((each) => (each ? "Checked" : "Unchecked")).join(", ")
                  : (column.choices ?? []).filter((choice) => ticked.includes(choice.id)).map((choice) => choice.label).join(", ")}
              </span>
            ))}
            {sorted && (
              <span>
                Sorted by {(sorted.name || "Untitled").toLowerCase()}, {tab.sort!.desc ? "descending" : "ascending"}
              </span>
            )}
            <button type="button" className="lk" onClick={() => clearFilters(true)}>
              Clear
            </button>
          </div>
        )}
      </div>
      <div id="db" role="tabpanel" aria-labelledby={`tab-${view}`}>
        {rows.length === 0 && view !== "calendar" ? (
          <div className="nil">
            <p className="mb-2">{narrowed ? "No rows match." : "No rows yet."}</p>
            <button type="button" className="lk" onClick={narrowed ? () => clearFilters(false) : () => void add(view !== "table")}>
              {narrowed ? "Clear filters" : "Add a row"}
            </button>
          </div>
        ) : view === "table" ? (
          <Table database={page} schema={schema} rows={rows} add={() => void add(false)} />
        ) : view === "board" ? (
          <Board database={page} schema={schema} rows={rows} cleared={() => setQuery(null)} />
        ) : (
          <Calendar database={page} schema={schema} rows={rows} cleared={() => setQuery(null)} />
        )}
      </div>
    </div>
  );
}

/** Which column a Board groups by, or a Calendar places rows by. */
function ByMenu({ database, schema, view }: { database: string; schema: DatabaseSchema; view: "board" | "calendar" }) {
  const type = view === "board" ? "select" : "date";
  const candidates = schema.columns.filter((column) => column.type === type);
  if (candidates.length === 0) return null;
  const chosen = byColumn(schema, schema.tabs[view], type);
  const what = view === "board" ? "Group by" : "Date column";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton icon={view === "board" ? "status" : "cal"} label={`${what}: ${chosen?.name || "none"}`} className="ml-2" />
      </DropdownMenuTrigger>
      <DropdownMenuContent aria-label={what}>
        <DropdownMenuLabel>{what}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={chosen?.id ?? ""} onValueChange={(id) => void editTab(database, view, () => ({ by: id }))}>
          {candidates.map((column) => (
            <DropdownMenuRadioItem key={column.id} value={column.id} icon={TYPES[type][1]}>
              {column.name || "Untitled"}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Tick boxes for every Select, Multi-select and Checkbox column. */
function FilterButton({ database, schema, view, on }: { database: string; schema: DatabaseSchema; view: View; on: boolean }) {
  const columns = schema.columns.filter((column) => column.type === "select" || column.type === "multi" || column.type === "checkbox");
  const filter = schema.tabs[view].filter;
  const tick = (column: string, value: string | boolean, ticked: boolean) =>
    void editTab(database, view, (now) => {
      const rest = (now.filter[column] ?? []).filter((each) => each !== value);
      const next = ticked ? [...rest, value] : rest;
      const { [column]: _, ...others } = now.filter;
      return { filter: next.length ? { ...others, [column]: next } : others };
    });
  return (
    <Popover>
      <PopoverTrigger asChild>
        <IconButton id="db-filter" icon="filter" label="Filter" className={cn(on && "on")} aria-haspopup="dialog" />
      </PopoverTrigger>
      <PopoverContent
        aria-label="Filter"
        align="end"
        onKeyDown={(event) => {
          const by = ({ ArrowDown: 1, ArrowUp: -1 } as Record<string, number>)[event.key];
          if (!by) return;
          event.preventDefault();
          const boxes = [...event.currentTarget.querySelectorAll("input")];
          boxes[(boxes.indexOf(document.activeElement as HTMLInputElement) + by + boxes.length) % boxes.length]?.focus();
        }}
      >
        {columns.length === 0 && <p className="gl">Only Select, Multi-select and Checkbox columns can be filtered.</p>}
        {columns.map((column) => {
          const options: [string | boolean, ReactNode, string][] =
            column.type === "checkbox"
              ? [
                  [true, "Checked", "Checked"],
                  [false, "Unchecked", "Unchecked"],
                ]
              : (column.choices ?? []).map((choice) => [choice.id, <Pill choice={choice} />, choice.label]);
          return (
            <div key={column.id} role="group" aria-label={column.name || "Untitled"}>
              <div className="gl" aria-hidden="true">
                {column.name || "Untitled"}
              </div>
              {options.map(([value, drawn, label]) => (
                <label key={String(value)} className="mi">
                  <Tick label={label} saved={filter[column.id]?.includes(value) ?? false} change={(on) => tick(column.id, value, on)} />
                  {drawn}
                </label>
              ))}
            </div>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}

/** A tick box that shows a click at once; the saved value wins when it comes back. Keeps its focus throughout. */
function Tick({ label, saved, change }: { label: string; saved: boolean; change: (on: boolean) => void }) {
  const [on, setOn] = useState(saved);
  useEffect(() => setOn(saved), [saved]);
  return (
    <input
      type="checkbox"
      aria-label={label}
      checked={on}
      onChange={(event) => {
        setOn(event.currentTarget.checked);
        change(event.currentTarget.checked);
      }}
    />
  );
}

/** One column, ascending or descending, or no sort. The table's column menus change the same setting. */
function SortMenu({ database, schema, view }: { database: string; schema: DatabaseSchema; view: View }) {
  const sort = schema.tabs[view].sort;
  const column = columnIn(schema, sort?.column);
  /** Worked out from the sort as saved when the change gets its turn. */
  const sortBy = (next: (now: Tab["sort"]) => Tab["sort"]) => void editTab(database, view, (now) => ({ sort: next(now.sort) }));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton icon="sort" label="Sort" className={cn(column && "on")} />
      </DropdownMenuTrigger>
      <DropdownMenuContent aria-label="Sort" align="end">
        <DropdownMenuLabel>Sort by</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={column?.id ?? ""} onValueChange={(id) => sortBy((now) => ({ column: id, desc: now?.column === id && now.desc }))}>
          {schema.columns.map((each) => (
            <DropdownMenuRadioItem key={each.id} value={each.id} icon={TYPES[each.type][1]}>
              {each.name || "Untitled"}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup value={column ? (sort!.desc ? "desc" : "asc") : ""} onValueChange={(way) => sortBy((now) => now && { ...now, desc: way === "desc" })}>
          <DropdownMenuRadioItem value="asc" disabled={!column}>
            Ascending
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="desc" disabled={!column}>
            Descending
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem icon="x" disabled={!column} onSelect={() => sortBy(() => null)}>
          No sort
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The database's title. It has no text to save it with, so it is saved on its own. */
function DbTitle({ page }: { page: Page }) {
  const own = useRef<HTMLSpanElement>(null);
  const locked = useStore((state) => state.locked);
  useEffect(() => {
    const here = own.current!;
    if (document.activeElement !== here && here.textContent !== page.title) here.textContent = page.title;
  }, [page.title]);
  return (
    <h1>
      <span
        ref={own}
        role="textbox"
        aria-label="Page title"
        data-ph="Untitled"
        spellCheck={false}
        contentEditable={locked ? false : "plaintext-only"}
        suppressContentEditableWarning
        tabIndex={0}
        onInput={(event) => {
          const here = event.currentTarget;
          if (!(event.nativeEvent as InputEvent).isComposing && here.textContent === "") here.replaceChildren();
        }}
        // Saved once, when the title loses the focus (Enter, a click elsewhere, or leaving the page).
        onBlur={(event) => {
          const next = (event.currentTarget.textContent ?? "").replace(/\s*\n\s*/g, " ").trim();
          if (next !== (livePage(page.id)?.title ?? next)) renamePage(page.id, next);
        }}
        onKeyDown={(event) => {
          if (isIme(event.nativeEvent) || event.key !== "Enter") return;
          event.preventDefault();
          event.currentTarget.blur();
        }}
      />
    </h1>
  );
}

const WIDTHS: Record<Column["type"], number> = { title: 0, text: 180, url: 180, number: 128, select: 118, multi: 170, date: 126, checkbox: 96, relation: 170, formula: 128 };

function Table({ database, schema, rows, add }: { database: Page; schema: DatabaseSchema; rows: readonly Page[]; add: () => void }) {
  const current = useStore((state) => (state.panel && !state.narrow ? state.open?.id : null));
  const { columns } = schema;
  const tab = schema.tabs.table;
  const sorted = columnIn(schema, tab.sort?.column);
  return (
    <div className="scx">
      <table className="tbl" style={{ minWidth: Math.max(690, 240 + columns.reduce((sum, column) => sum + WIDTHS[column.type], 0)) }}>
        <colgroup>
          {columns.map((column) => (
            <col key={column.id} style={column.type === "title" ? undefined : { width: WIDTHS[column.type] }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {columns.map((column) => (
              <Header key={column.id} database={database.id} schema={schema} column={column} sort={sorted?.id === column.id ? tab.sort : null} />
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <Row key={row.id} row={row} columns={columns} current={row.id === current} />
          ))}
          <tr>
            <td colSpan={columns.length}>
              <button type="button" className="new" aria-label="New row" onClick={add}>
                <Icon name="plus" />
                New
              </button>
            </td>
          </tr>
        </tbody>
        <tfoot>
          <tr>
            {columns.map((column) => (
              <td key={column.id} className={cn(column.type === "number" && "num")}>
                {column.type === "title" && (
                  <>
                    Count<b>{rows.length}</b>
                  </>
                )}
                {column.type === "number" && (
                  <>
                    Sum<b>{numberText(total(rows.map((row) => cellOf(row, column) as number | null)), column)}</b>
                  </>
                )}
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/** Each edit brings a whole new page list; a row draws again only when its own values or the columns changed. */
const Row = memo(
  function Row({ row, columns, current }: { row: Page; columns: readonly Column[]; current: boolean }) {
    return (
      <tr className={cn(current && "cur")} data-row={row.id}>
        {columns.map((column) => (
          <td key={column.id} className={cn(column.type === "title" && "nm", column.type === "number" && "num")}>
            <CellEditor row={row} column={column} area="t" />
            {column.type === "title" && (
              <button type="button" className="btn sec" aria-label={`Open ${titleOf(row)}`} onClick={() => openRow(row.id)}>
                Open
              </button>
            )}
          </td>
        ))}
      </tr>
    );
  },
  (a, b) => a.row.props === b.row.props && a.row.title === b.row.title && a.columns === b.columns && a.current === b.current,
);

const newId = () => crypto.randomUUID();
/** A column just added starts with its name being typed. */
let renameFirst: string | null = null;
/** The column being dragged. Kept here, not read from dataTransfer: WebKit hides a custom type there during the drag. */
let draggedColumn: string | null = null;

function Header({ database, schema, column, sort }: { database: string; schema: DatabaseSchema; column: Column; sort: DatabaseSchema["tabs"]["table"]["sort"] }) {
  const [renaming, setRenaming] = useState(() => renameFirst === column.id);
  const [choosing, setChoosing] = useState(false);
  const [over, setOver] = useState(false);
  const [menu, setMenu] = useState(false);
  const wasOpen = useRef(false);
  const then = useRef<(() => void) | null>(null);
  const [name, icon] = [column.name || "Untitled", TYPES[column.type][1]];

  // Each change works on the schema as saved when its turn comes, never on what this header was drawn with.
  const edit = (change: (schema: DatabaseSchema) => DatabaseSchema) => editSchema(database, change);
  const change = (patch: Partial<Column> | ((now: Column) => Partial<Column>)) =>
    edit((now) => ({
      ...now,
      columns: now.columns.map((each) => (each.id === column.id ? { ...each, ...(typeof patch === "function" ? patch(each) : patch) } : each)),
    }));
  const sortBy = (next: typeof sort) => edit((now) => ({ ...now, tabs: { ...now.tabs, table: { ...now.tabs.table, sort: next } } }));
  const retype = (type: Column["type"]) =>
    change((now) => ({ type, ...(type === "number" && !now.format && { format: "plain" }), ...((type === "select" || type === "multi") && !now.choices && { choices: [] }) }));
  const addColumn = async () => {
    const id = newId();
    renameFirst = id;
    await edit((now) => ({ ...now, columns: now.columns.toSpliced(now.columns.findIndex((each) => each.id === column.id) + 1, 0, { id, name: "Text", type: "text" }) }));
  };
  const own = useRef<HTMLButtonElement>(null);
  const at = schema.columns.findIndex((each) => each.id === column.id);
  const move = async (step: -1 | 1) => {
    await edit((now) => {
      const from = now.columns.findIndex((each) => each.id === column.id);
      const to = from + step;
      if (from < 0 || to < 0 || to >= now.columns.length) return now;
      return { ...now, columns: now.columns.toSpliced(from, 1).toSpliced(to, 0, now.columns[from]!) };
    });
    requestAnimationFrame(() => {
      // The menu left focus on nothing. If the save was slow and the user has gone elsewhere since, leave it there.
      if (document.activeElement && document.activeElement !== document.body) return;
      own.current?.focus();
      // To focus(), a header under the fixed first column is in view already: scroll it out from there.
      const cell = own.current?.closest("th");
      const first = cell?.parentElement?.firstElementChild;
      if (!cell || !first || first === cell) return;
      const under = first.getBoundingClientRect().right - cell.getBoundingClientRect().left;
      if (under > 0) cell.closest(".scx")!.scrollLeft -= under;
    });
  };

  return (
    <th
      scope="col"
      data-col={column.id}
      className={cn(column.type === "number" && "num", over && "over")}
      aria-sort={sort ? (sort.desc ? "descending" : "ascending") : undefined}
      // The cell drags, not its button, as a board card and a sidebar row do: WebKit drops nothing on a header
      // whose draggable button is both the thing dragged and the thing under the pointer.
      draggable={!renaming}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("application/x-daftar-column", column.id); // WebKit does not start a drag without data.
        draggedColumn = column.id;
      }}
      onDragEnd={() => {
        draggedColumn = null;
        setOver(false);
      }}
      onDragEnter={(event) => draggedColumn && event.preventDefault()}
      onDragOver={(event) => {
        if (!draggedColumn) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setOver(true);
      }}
      onDragLeave={({ currentTarget, clientX, clientY }) => {
        // Not relatedTarget: WebKit leaves it empty when the mouse only moves onto the button inside.
        const { left, right, top, bottom } = currentTarget.getBoundingClientRect();
        if (clientX <= left || clientX >= right || clientY <= top || clientY >= bottom) setOver(false);
      }}
      onDrop={(event) => {
        setOver(false);
        const id = draggedColumn;
        draggedColumn = null; // The header is drawn anew in its place, so its own dragend may never come.
        if (!id) return;
        event.preventDefault();
        if (id === column.id) return;
        void edit((now) => {
          const from = now.columns.findIndex((each) => each.id === id);
          const to = now.columns.findIndex((each) => each.id === column.id);
          if (from < 0 || to < 0) return now;
          const rest = now.columns.toSpliced(from, 1);
          return { ...now, columns: rest.toSpliced(rest.findIndex((each) => each.id === column.id) + (from < to ? 1 : 0), 0, now.columns[from]!) };
        });
      }}
    >
      {renaming ? (
        <input
          className="cell"
          aria-label="Column name"
          defaultValue={column.name}
          autoFocus
          onFocus={(event) => {
            renameFirst = null;
            event.currentTarget.select();
          }}
          onBlur={(event) => {
            setRenaming(false);
            const next = event.currentTarget.value.trim();
            if (next && next !== column.name) void change({ name: next });
          }}
          onKeyDown={(event) => {
            if (isIme(event.nativeEvent)) return;
            if (event.key === "Escape") event.currentTarget.value = column.name;
            if (event.key !== "Enter" && event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.blur();
            requestAnimationFrame(() => own.current?.focus());
          }}
        />
      ) : (
        <Popover open={choosing} onOpenChange={setChoosing}>
          <DropdownMenu open={menu} onOpenChange={setMenu}>
            <PopoverAnchor asChild>
              <DropdownMenuTrigger asChild>
                <button
                  ref={own}
                  type="button"
                  // Radix opens the menu on a mouse press and cancels the press, and with it any drag (WebKit and Chromium
                  // alike). Marked as handled, Radix leaves the press alone: the menu opens on the click, the drag can start.
                  // The press alone closes an open menu, so the click must not open it again.
                  onPointerDown={(event) => {
                    wasOpen.current = menu;
                    if (event.pointerType === "mouse") event.defaultPrevented = true;
                  }}
                  onClick={() => {
                    setMenu(!menu && !wasOpen.current);
                    wasOpen.current = false;
                  }}
                >
                  <Icon name={icon} />
                  <span className="cut">{name}</span>
                  {sort && <Icon name={sort.desc ? "down" : "up"} />}
                </button>
              </DropdownMenuTrigger>
            </PopoverAnchor>
            <DropdownMenuContent
              aria-label={name}
              onCloseAutoFocus={(event) => {
                if (!then.current) return;
                event.preventDefault();
                then.current();
                then.current = null;
              }}
            >
              <DropdownMenuItem icon="up" onSelect={() => sortBy({ column: column.id, desc: false })}>
                Sort ascending
              </DropdownMenuItem>
              <DropdownMenuItem icon="down" onSelect={() => sortBy({ column: column.id, desc: true })}>
                Sort descending
              </DropdownMenuItem>
              {sort && (
                <DropdownMenuItem icon="x" onSelect={() => sortBy(null)}>
                  Remove sort
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem icon="pencil" onSelect={() => (then.current = () => setRenaming(true))}>
                Rename
              </DropdownMenuItem>
              {column.type !== "title" && (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger icon={icon}>Type</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent aria-label="Type">
                    <DropdownMenuRadioGroup value={column.type} onValueChange={(type) => void retype(type as Column["type"])}>
                      {Object.entries(TYPES)
                        .filter(([type]) => type !== "title" && !isWorkedOut(type as Column["type"]))
                        .map(([type, [label, icon]]) => (
                          <DropdownMenuRadioItem key={type} value={type} icon={icon}>
                            {label}
                          </DropdownMenuRadioItem>
                        ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              )}
              {column.type === "number" && (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger icon="hash">Number format</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent aria-label="Number format">
                    <DropdownMenuRadioGroup value={column.format ?? "plain"} onValueChange={(format) => void change({ format: format as "plain" | "rupees" })}>
                      <DropdownMenuRadioItem value="plain">Plain</DropdownMenuRadioItem>
                      <DropdownMenuRadioItem value="rupees">Rupees (₹)</DropdownMenuRadioItem>
                    </DropdownMenuRadioGroup>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              )}
              {(column.type === "select" || column.type === "multi") && (
                <DropdownMenuItem icon="status" onSelect={() => (then.current = () => setChoosing(true))}>
                  Edit choices
                </DropdownMenuItem>
              )}
              <DropdownMenuItem icon="left" disabled={at === 0} onSelect={() => (then.current = () => void move(-1))}>
                Move left
              </DropdownMenuItem>
              <DropdownMenuItem icon="right" disabled={at === schema.columns.length - 1} onSelect={() => (then.current = () => void move(1))}>
                Move right
              </DropdownMenuItem>
              <DropdownMenuItem icon="plus" onSelect={() => (then.current = () => void addColumn())}>
                Add a column
              </DropdownMenuItem>
              {column.type !== "title" && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem icon="trash" danger onSelect={() => deleteColumn(database, column.id)}>
                    Delete column
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          {choosing && (
            <PopoverContent aria-label={`Choices of ${name}`} className="choices" onCloseAutoFocus={() => own.current?.focus()}>
              <Choices column={column} change={change} />
            </PopoverContent>
          )}
        </Popover>
      )}
    </th>
  );
}

/** Add, rename, recolour and reorder (drag, or Alt+Up/Down) a Select column's choices. */
function Choices({ column, change }: { column: Column; change: (patch: (now: Column) => Partial<Column>) => Promise<unknown> }) {
  const choices = column.choices ?? [];
  const list = useRef<HTMLUListElement>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  /** Works on the choices as saved when the change gets its turn. */
  const put = (next: (now: readonly Choice[]) => readonly Choice[]) => change((now) => ({ choices: next(now.choices ?? []) }));
  const recolour = (id: string, patch: Partial<Choice>) => put((now) => now.map((each) => (each.id === id ? { ...each, ...patch } : each)));
  const move = (id: string, to: number) => {
    if (to < 0 || to >= choices.length) return;
    return put((now) => {
      const at = now.findIndex((each) => each.id === id);
      return at < 0 || at === to ? now : now.toSpliced(at, 1).toSpliced(to, 0, now[at]!);
    });
  };
  return (
    <>
      <ul ref={list}>
        {choices.map((choice, at) => (
          <li
            key={choice.id}
            className={cn(dragged === choice.id && "drag")}
            onDragOver={(event) => dragged && event.preventDefault()}
            onDrop={() => dragged && void move(dragged, at)}
          >
            <span className="grip" draggable aria-hidden="true" onDragStart={(event) => (event.dataTransfer.setData("text/plain", ""), setDragged(choice.id))} onDragEnd={() => setDragged(null)}>
              <Icon name="grip" />
            </span>
            <input
              key={choice.label}
              aria-label="Choice name"
              defaultValue={choice.label}
              spellCheck={false}
              onBlur={(event) => {
                const label = event.currentTarget.value.trim();
                if (label && label !== choice.label) void recolour(choice.id, { label });
                else event.currentTarget.value = choice.label;
              }}
              onKeyDown={async (event) => {
                if (isIme(event.nativeEvent)) return;
                if (event.key === "Enter") return event.currentTarget.blur();
                const by = event.altKey && { ArrowUp: -1, ArrowDown: 1 }[event.key];
                if (!by) return;
                event.preventDefault();
                await move(choice.id, at + by);
                list.current?.querySelectorAll("input")[at + by]?.focus();
              }}
            />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className="ib" aria-label={`Colour of ${choice.label}: ${choice.colour}`} title="Colour">
                  <Pill choice={{ ...choice, label: "" }} />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent aria-label="Colour">
                <DropdownMenuRadioGroup value={choice.colour} onValueChange={(colour) => void recolour(choice.id, { colour: colour as Choice["colour"] })}>
                  {COLOURS.map((colour) => (
                    <DropdownMenuRadioItem key={colour} value={colour}>
                      <Pill choice={{ id: colour, label: colour[0]!.toUpperCase() + colour.slice(1), colour }} />
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="new"
        onClick={async () => {
          await put((now) => [...now, { id: newId(), label: `Choice ${now.length + 1}`, colour: COLOURS[now.length % COLOURS.length]! }]);
          const inputs = list.current?.querySelectorAll("input");
          inputs?.[inputs.length - 1]?.select();
        }}
      >
        <Icon name="plus" />
        Add a choice
      </button>
    </>
  );
}
