import { type CSSProperties, memo, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { type Choice, COLOURS, type Column, type DatabaseSchema, type Page, type Tab } from "../../api.ts";
import type { Result } from "../../formula.ts";
import { databasesOf, type Side, targetProblem } from "../../links.ts";
import { pageById, rowsOf } from "../../pages.ts";
import { cn } from "../cn.ts";
import { isIme } from "../ime.ts";
import { Icon, type IconName } from "../icons.tsx";
import { deleteColumn, editSchema, getState, hideSide, livePage, openPage, openRow, renamePage, titleOf, useStore } from "../store.ts";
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
import { CellEditor, Pill, TYPES } from "./Cells.tsx";
import { byColumn, cellOf, checkOf, columnIn, filtersOf, fitWidth, heldText, isNumeric, kindOf, type Links, linksOf, numberText, resultOf, resultsOf, sameLink, sameLinks, sameResult, sameResults, schemaOf, shownColumns, shownRows, total, turnInto, widthLimits, type Widths, widthsOf } from "./data.ts";
import { FormulaEditor, FormulaItem } from "./Formula.tsx";
import { addRow, Board, Calendar, editTab } from "./Views.tsx";

export type View = "table" | "board" | "calendar";
export const VIEWS: [View, string, "table" | "board" | "cal"][] = [
  ["table", "Table", "table"],
  ["board", "Board", "board"],
  ["calendar", "Calendar", "cal"],
];
/** The tab each database shows, and what Search rows holds: for this session only, never saved. */
// By project too: a copy has the same ids.
const tabs = new Map<string, View>();
const searches = new Map<string, string>();
const keyOf = (database: string) => `${getState().folder}\n${database}`;
export const tabOf = (database: string) => tabs.get(keyOf(database)) ?? "table";
/** Opens a database on one of its tabs. */
export const openDatabase = (id: string, view: View) => {
  tabs.set(keyOf(id), view);
  return openPage(id);
};

/** The rows in the order the database's current tab shows them. */
export const rowsInView = (pages: readonly Page[], database: Page, today: string) => {
  const schema = schemaOf(database);
  return schema && schema !== "unreadable" ? shownRows(pages, database.id, schema, schema.tabs[tabOf(database.id)], today, searches.get(keyOf(database.id))) : [];
};

const focusTitleOf = (row: string) =>
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`#db tr[data-row="${row}"] td.nm input`)?.focus());
const focusSoon = (selector: string) => requestAnimationFrame(() => document.querySelector<HTMLElement>(selector)?.focus());

/** A database: a header with its icon, title and views, and the current view. `icon` is the page's icon picker. */
export function DatabasePage({ page, icon }: { page: Page; icon: ReactNode }) {
  const schema = schemaOf(page);
  const pages = useStore((state) => state.pages);
  const today = useStore((state) => state.today);
  const [view, setView] = useState(() => tabOf(page.id));
  /** Null: the search field is closed. */
  const [query, setQueryState] = useState<string | null>(() => searches.get(keyOf(page.id)) ?? null);
  const setQuery = (next: string | null) => {
    if (next === null) searches.delete(keyOf(page.id));
    else searches.set(keyOf(page.id), next);
    setQueryState(next);
  };
  const choose = (next: View) => {
    tabs.set(keyOf(page.id), next);
    setView(next);
    document.getElementById(`tab-${next}`)?.focus();
  };
  const readable = schema !== "unreadable" && schema !== null;
  const shown = readable ? schema.tabs[view] : null;
  const rows = useMemo(() => (shown ? shownRows(pages, page.id, schema as DatabaseSchema, shown, today, query ?? "") : []), [pages, page.id, schema, shown, today, query]);
  if (!readable)
    return (
      <div className="dbp">
        <div id="dbbar">
          <div className="dbh">
            <div className="dbt">
              {icon}
              <DbTitle page={page} />
            </div>
          </div>
        </div>
        <p role="alert" className="p-4">
          Daftar cannot show this database, so it was left unchanged.
        </p>
      </div>
    );
  const tab = schema.tabs[view]; // The same object as `shown` above, by the schema cache.
  const filters = filtersOf(pages, page.id, schema, tab);
  const sorted = view === "calendar" ? null : columnIn(shownColumns(pages, page.id, schema), tab.sort?.column);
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
      <div id="dbbar">
        <div className="dbh">
          <div className="dbt">
            {icon}
            <DbTitle page={page} />
            <span className="count" title="Rows">
              {rows.length}
              <span className="sr-only">{rows.length === 1 ? " row" : " rows"}</span>
            </span>
          </div>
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
                  className="tab"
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
        </div>
        {(filters.length > 0 || sorted) && (
          <div className="active">
            {filters.map(([column, ticked]) => (
              <span key={column.id}>
                {column.name || "Untitled"}:{" "}
                {column.type === "formula"
                  ? ticked.map((each) => (each === true ? "Yes" : each === false ? "No" : each)).join(", ")
                  : column.type === "checkbox"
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
          <Table database={page} schema={schema} rows={rows} pages={pages} today={today} add={() => void add(false)} />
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
        <IconButton icon={view === "board" ? "status" : "cal"} label={`${what}: ${chosen?.name || "none"}`} />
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

/** Tick boxes for every Select, Multi-select and Checkbox column, and for formulas that give text or Yes/No. */
function FilterButton({ database, schema, view, on }: { database: string; schema: DatabaseSchema; view: View; on: boolean }) {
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
        <Ticks database={database} schema={schema} filter={schema.tabs[view].filter} tick={tick} />
      </PopoverContent>
    </Popover>
  );
}

/** At most this many values of a text formula are offered. */
const OFFERED = 20;
/** Its own component, so that the values are only gathered while the filter is open. */
function Ticks({ database, schema, filter, tick }: { database: string; schema: DatabaseSchema; filter: Tab["filter"]; tick: (column: string, value: string | boolean, on: boolean) => void }) {
  const pages = useStore((state) => state.pages);
  const today = useStore((state) => state.today);
  // What was ticked when this opened stays listed, so taking a tick away does not take its box away too.
  const [opened] = useState(filter);
  const columns = schema.columns.flatMap((column) => {
    const kind = kindOf(pages, database, column);
    return column.type === "select" || column.type === "multi" || column.type === "checkbox" || kind === "text" || kind === "bool" ? [[column, kind] as const] : [];
  });
  if (columns.length === 0) return <p className="gl">Only Select, Multi-select and Checkbox columns can be filtered, and formulas that give text or Yes/No.</p>;
  return columns.map(([column, kind]) => {
    let options: [string | boolean, ReactNode, string][];
    let more = 0;
    if (column.type === "checkbox" || kind === "bool") {
      const [on, off] = kind ? ["Yes", "No"] : ["Checked", "Unchecked"];
      options = [
        [true, on, on!],
        [false, off, off!],
      ];
    } else if (kind === "text") {
      const results = rowsOf(pages, database).map((row) => resultOf(pages, row, column, today));
      const all = [...new Set(results.flatMap((each) => (each.kind === "text" ? [each.text] : [])))].sort((a, b) => a.localeCompare(b));
      more = Math.max(0, all.length - OFFERED);
      const ticked = [...(filter[column.id] ?? []), ...(opened[column.id] ?? [])].filter((each) => typeof each === "string");
      options = [...new Set([...all.slice(0, OFFERED), ...ticked])].map((each) => [each, <span className="cut">{each}</span>, each]);
    } else options = (column.choices ?? []).map((choice) => [choice.id, <Pill choice={choice} />, choice.label]);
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
        {more > 0 && (
          <p className="gl">
            The first {OFFERED} of {OFFERED + more} values. Search rows finds the others.
          </p>
        )}
      </div>
    );
  });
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
  const pages = useStore((state) => state.pages);
  const columns = shownColumns(pages, database, schema);
  const sort = schema.tabs[view].sort;
  const column = columnIn(columns, sort?.column);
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
          {columns.map((each) => (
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
  const [folder] = useState(() => getState().folder!);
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
        title={page.title}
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
          if (next !== (livePage(page.id)?.title ?? next)) renamePage(page.id, next, folder);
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

/** Fills its container while the Name column takes the room that is left, else is as wide as its columns. */
const tableSize = (widths: readonly (number | null)[]) => {
  const sum = widths.reduce<number>((all, width) => all + (width ?? 0), 0);
  const auto = widths.includes(null);
  const px = (width: number | null | undefined) => (width == null ? "" : `${width}px`);
  return { width: auto ? "" : px(sum), minWidth: auto ? px(Math.max(690, 240 + sum)) : "", "--first": px(widths[0]) };
};
/** Widths that are not in the schema yet, by table: of the edge being dragged, and of the saves on their way. */
const asked = new Map<string, { saves: number; saving: Widths; moving: Widths | null }>();
const askedOf = (key: string) => asked.get(key) ?? { saves: 0, saving: {}, moving: null };
const ask = (key: string, change: Partial<ReturnType<typeof askedOf>>) => {
  const next = { ...askedOf(key), ...change };
  if (next.saves || next.moving) asked.set(key, next);
  else asked.delete(key); // What is saved counts again, also when a save failed.
};
const widthsNow = (database: string, columns: readonly Column[], schema: DatabaseSchema) => {
  const { saving, moving } = askedOf(keyOf(database));
  return widthsOf(columns, { ...schema.widths, ...saving, ...moving });
};

type TableProps = { database: Page; schema: DatabaseSchema; rows: readonly Page[]; pages: readonly Page[]; today: string; add: () => void };
function Table({ database, schema, rows, pages, today, add }: TableProps) {
  const current = useStore((state) => (state.panel && !state.narrow ? state.open?.id : null));
  const columns = shownColumns(pages, database.id, schema);
  const tab = schema.tabs.table;
  const sorted = columnIn(columns, tab.sort?.column);
  // The same set until a column's kind changes, so that rows can compare it.
  const ids = columns.filter((column) => isNumeric(pages, database.id, column)).map((column) => column.id).join("\n");
  const numeric = useMemo(() => new Set(ids.split("\n")), [ids]);
  const formulas = columns.filter((column) => column.type === "formula");
  const results = rows.map((row) => resultsOf(pages, row, formulas, today));
  const links = rows.map((row) => linksOf(pages, row, columns));
  const widths = widthsNow(database.id, columns, schema);
  return (
    <div className="scx">
      <table className="tbl" style={tableSize(widths) as CSSProperties}>
        <colgroup>
          {columns.map((column, i) => (
            <col key={column.id} style={{ width: widths[i] ?? undefined }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {columns.map((column, i) => (
              <Header key={column.id} database={database.id} schema={schema} column={column} width={widths[i]!} pages={pages} first={rows[0]} numeric={numeric.has(column.id)} sort={sorted?.id === column.id ? tab.sort : null} />
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <Row key={row.id} row={row} columns={columns} numeric={numeric} results={results[i]!} links={links[i]!} current={row.id === current} />
          ))}
          <tr>
            <td colSpan={columns.length}>
              <button type="button" className="new" aria-label="New row" onClick={add}>
                <Icon name="plus" />
                <span>New</span>
              </button>
            </td>
          </tr>
        </tbody>
        <tfoot>
          <tr>
            {columns.map((column) => (
              <td key={column.id} className={cn(numeric.has(column.id) && "num")}>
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
                {column.type === "formula" && numeric.has(column.id) && (
                  <FormulaSum pages={pages} database={database.id} column={column} results={results.map((each) => each[formulas.indexOf(column)]!)} />
                )}
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/** Never a sum with a row missing from it: with an error among the rows, their number shows instead. */
function FormulaSum({ pages, database, column, results }: { pages: readonly Page[]; database: string; column: Column; results: readonly Result[] }) {
  const errors = results.filter((each) => each.kind === "error").length;
  if (errors) return <b>{`${errors} ${errors === 1 ? "error" : "errors"}`}</b>;
  const check = checkOf(pages, database, column.id);
  const sum = total(results.map((each) => (each.kind === "number" ? each.exact : null)));
  return (
    <>
      Sum<b>{numberText(sum, "error" in check ? column : check)}</b>
    </>
  );
}

/** One value can stand in every row, such as a share of a total. Then every row draws again, but only the cell that shows it. */
const Cell = memo(
  CellEditor,
  (a, b) =>
    a.row.props === b.row.props &&
    a.row.title === b.row.title &&
    a.column === b.column &&
    (a.result === b.result || (!!a.result && !!b.result && sameResult(a.result, b.result))) &&
    (a.links === b.links || (!!a.links && !!b.links && sameLink(a.links, b.links))),
);

type RowProps = { row: Page; columns: readonly Side[]; numeric: ReadonlySet<string>; results: readonly Result[]; links: ReadonlyMap<string, Links>; current: boolean };
/** Each edit brings a whole new page list; a row draws again only when its own values, its results, its links or the columns changed. */
const Row = memo(
  function Row({ row, columns, numeric, results, links, current }: RowProps) {
    let formulas = 0;
    return (
      <tr className={cn(current && "cur")} data-row={row.id}>
        {columns.map((column) => (
          <td key={column.id} className={cn(column.type === "title" && "nm", numeric.has(column.id) && "num")}>
            <Cell row={row} column={column} area="t" result={column.type === "formula" ? results[formulas++] : undefined} links={links.get(column.id)} />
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
  (a, b) => a.row.props === b.row.props && a.row.title === b.row.title && a.columns === b.columns && a.numeric === b.numeric && a.current === b.current && sameResults(a.results, b.results) && sameLinks(a.links, b.links),
);

const newId = () => crypto.randomUUID();
/** A column just added starts with its name being typed. */
let renameFirst: string | null = null;
/** The column being dragged. Kept here, not read from dataTransfer: WebKit hides a custom type there during the drag. */
let draggedColumn: string | null = null;

type HeaderProps = {
  database: string;
  schema: DatabaseSchema;
  /** An own column, or the other side of a link, whose name is kept in the database it comes from. */
  column: Side;
  /** Null: the room that is left. */
  width: number | null;
  pages: readonly Page[];
  /** The first row shown: the formula editor shows its result. */
  first: Page | undefined;
  numeric: boolean;
  sort: Tab["sort"];
};
function Header({ database, schema, column, width, pages, first, numeric, sort }: HeaderProps) {
  const [renaming, setRenaming] = useState(() => renameFirst === column.id);
  /** What the popover on this header edits. */
  const [editing, setEditing] = useState<"choices" | "formula" | null>(null);
  const [over, setOver] = useState(false);
  const [menu, setMenu] = useState(false);
  const wasOpen = useRef(false);
  const then = useRef<(() => void) | null>(null);
  const [name, icon] = [column.name || "Untitled", TYPES[column.type][1]];
  const otherSide = column.from !== undefined;
  const check = column.type === "formula" ? checkOf(pages, database, column.id) : null;

  // Each change works on the schema as saved when its turn comes, never on what this header was drawn with.
  const edit = (change: (schema: DatabaseSchema) => DatabaseSchema) => editSchema(database, change);
  const change = (patch: Partial<Column> | ((now: Column) => Partial<Column>)) =>
    edit((now) => ({
      ...now,
      columns: now.columns.map((each) => (each.id === column.id ? { ...each, ...(typeof patch === "function" ? patch(each) : patch) } : each)),
    }));
  const rename = (name: string) => (otherSide ? editBack(name) : change({ name }));
  /** Names the other side of this link, which also shows it. It is stored with the main column. */
  const editBack = (back: string) =>
    editSchema(column.from ?? database, (now) => ({ ...now, columns: now.columns.map((each) => (each.id === column.id ? { ...each, back } : each)) }));
  const linkTo = (target: string) => edit((now) => {
    const at = now.columns.find((each) => each.id === column.id);
    return at ? turnInto(now, { id: at.id, name: at.name, type: "relation", target, back: livePage(database)?.title ?? "" }) : now;
  });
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
      aria-label={column.name || "Untitled"} // Or its edge would be part of its name.
      className={cn(numeric && "num", over && "over")}
      aria-sort={sort ? (sort.desc ? "descending" : "ascending") : undefined}
      // The cell drags, not its button, as a board card and a sidebar row do: WebKit drops nothing on a header
      // whose draggable button is both the thing dragged and the thing under the pointer.
      draggable={!renaming && !otherSide}
      onDragStart={(event) => {
        if (event.currentTarget.querySelector(".rsz.on")) return event.preventDefault(); // Its edge is being dragged.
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
          if (from < 0) return now;
          const rest = now.columns.toSpliced(from, 1);
          if (to < 0) return { ...now, columns: [...rest, now.columns[from]!] }; // On an other side, which come after all own ones.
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
            if (next && next !== column.name) void rename(next);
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
        // The formula editor is modal: a click that misses it must not also open a page and take the text with it.
        <Popover open={editing !== null} modal={editing === "formula"} onOpenChange={(open) => !open && setEditing(null)}>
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
              {column.type === "relation" && !otherSide && column.back === null && targetProblem(pages, column.target) === null && (
                <DropdownMenuItem icon={icon} onSelect={() => void editBack(livePage(database)?.title ?? "")}>
                  {`Show in ${titleOf(pageById(pages, column.target!)!)}`}
                </DropdownMenuItem>
              )}
              {otherSide && (
                <DropdownMenuItem icon="x" onSelect={() => void hideSide(column)}>
                  Hide in this database
                </DropdownMenuItem>
              )}
              {column.type !== "title" && column.type !== "formula" && column.type !== "relation" && (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger icon={icon}>Type</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent aria-label="Type">
                    <DropdownMenuRadioGroup value={column.type} onValueChange={(type) => void retype(type as Column["type"])}>
                      {Object.entries(TYPES)
                        .filter(([type]) => type !== "title" && type !== "relation" && type !== "formula")
                        .map(([type, [label, icon]]) => (
                          <DropdownMenuRadioItem key={type} value={type} icon={icon}>
                            {label}
                          </DropdownMenuRadioItem>
                        ))}
                    </DropdownMenuRadioGroup>
                    {/* Not one of the radio items: choosing it changes nothing yet, it opens the editor. */}
                    <FormulaItem database={database} column={column} onSelect={() => (then.current = () => setEditing("formula"))} />
                    <LinkItem database={database} column={column} pick={(target) => void linkTo(target)} />
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              )}
              {column.type === "formula" && (
                <DropdownMenuItem icon={icon} onSelect={() => (then.current = () => setEditing("formula"))}>
                  Edit formula
                </DropdownMenuItem>
              )}
              {(column.type === "number" || (check && "kind" in check && check.kind === "number")) && (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger icon="hash">Number format</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent aria-label="Number format">
                    <DropdownMenuRadioGroup value={(check && "kind" in check ? check.format : column.format) ?? "plain"} onValueChange={(format) => void change({ format: format as "plain" | "rupees" })}>
                      <DropdownMenuRadioItem value="plain">Plain</DropdownMenuRadioItem>
                      <DropdownMenuRadioItem value="rupees">Rupees (₹)</DropdownMenuRadioItem>
                    </DropdownMenuRadioGroup>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              )}
              {(column.type === "select" || column.type === "multi") && (
                <DropdownMenuItem icon="status" onSelect={() => (then.current = () => setEditing("choices"))}>
                  Edit choices
                </DropdownMenuItem>
              )}
              {!otherSide && (
                <>
                  <DropdownMenuItem icon="left" disabled={at === 0} onSelect={() => (then.current = () => void move(-1))}>
                    Move left
                  </DropdownMenuItem>
                  <DropdownMenuItem icon="right" disabled={at === schema.columns.length - 1} onSelect={() => (then.current = () => void move(1))}>
                    Move right
                  </DropdownMenuItem>
                  <DropdownMenuItem icon="plus" onSelect={() => (then.current = () => void addColumn())}>
                    Add a column
                  </DropdownMenuItem>
                </>
              )}
              {column.type !== "title" && !otherSide && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem icon="trash" danger onSelect={() => deleteColumn(database, column.id)}>
                    Delete column
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          {editing === "formula" && (
            <FormulaEditor
              database={database}
              column={column}
              first={first}
              close={() => setEditing(null)}
              // After a click elsewhere the focus is where the click put it.
              onCloseAutoFocus={() => document.activeElement === document.body && own.current?.focus()}
            />
          )}
          {editing === "choices" && (
            <PopoverContent aria-label={`Choices of ${name}`} className="choices" onCloseAutoFocus={() => own.current?.focus()}>
              <Choices column={column} change={change} />
            </PopoverContent>
          )}
        </Popover>
      )}
      <WidthGrip database={database} column={column} width={width} />
    </th>
  );
}

const schemaTitle = (database: string) => {
  const schema = schemaOf(livePage(database));
  return schema && schema !== "unreadable" ? schema.columns.find((column) => column.type === "title")!.id : null;
};

/**
 * A column's right edge. Drag it, use the arrow keys, or double-click for the normal width. While it moves, only the
 * sizes of the table and its columns are set, by hand: drawing thousands of rows for each step would not keep up.
 */
function WidthGrip({ database, column, width }: { database: string; column: Side; width: number | null }) {
  const [held, setHeld] = useState(false);
  /** The width on screen, when it is not the one this was drawn with. */
  const [seen, setSeen] = useState<number | null>(null);
  const grip = useRef<HTMLDivElement>(null);
  /** The change that has not ended yet. `name` is the width of the Name column when it began. */
  const going = useRef<{ key: string; x: number; from: number; to: number; name: Widths } | null>(null);
  const { min, max } = widthLimits(column.type);
  const wide = (cell: HTMLElement) => Math.round(cell.getBoundingClientRect().width);
  const cell = () => grip.current!.closest("th")!;

  /** Sets the widths as they are now. `room` keeps the table's place while it gets narrower: at the end of its scroll it would slide under the pointer. */
  const lay = (room = 0) => {
    const schema = schemaOf(livePage(database));
    if (!schema || schema === "unreadable") return;
    const table = cell().closest("table")!;
    const widths = widthsNow(database, shownColumns(getState().pages, database, schema), schema);
    table.querySelectorAll("col").forEach((col, i) => (col.style.width = widths[i] == null ? "" : `${widths[i]}px`));
    const { width, minWidth, "--first": first } = tableSize(widths);
    Object.assign(table.style, { width, minWidth });
    if (!going.current) table.style.setProperty("--first", first); // It moves a first column that is partly scrolled off: not under the pointer.
    table.style.marginRight = room ? `${room}px` : "";
  };
  const start = (x: number) => {
    const key = keyOf(database);
    if (askedOf(key).moving) return; // One edge at a time.
    const from = wide(cell());
    // The Name column gives up the room that is left from here on, or it would take what this column gives.
    const title = schemaTitle(database);
    const name = title && cell().parentElement!.querySelector<HTMLElement>(`[data-col="${CSS.escape(title)}"]`);
    going.current = { key, x, from, to: from, name: name ? { [title]: fitWidth("title", wide(name)) } : {} };
    ask(key, { moving: {} });
  };
  const go = (next: number) => {
    const now = going.current!;
    now.to = fitWidth(column.type, next);
    ask(now.key, { moving: { ...now.name, [column.id]: now.to } });
    lay(Math.max(0, now.from - now.to));
    setSeen(now.to);
  };
  /** After a save that failed nothing is drawn again, so the table would keep the width that was refused. */
  const settle = () => {
    if (!grip.current || askedOf(keyOf(database)).moving) return;
    lay();
    setSeen(wide(cell()));
  };
  const save = async (change: Widths) => {
    const key = keyOf(database);
    const { saves, saving } = askedOf(key);
    ask(key, { saves: saves + 1, saving: { ...saving, ...change } });
    await editSchema(database, (now) => ({
      ...now,
      widths: Object.fromEntries(Object.entries({ ...now.widths, ...change }).filter((each): each is [string, number] => each[1] !== null)),
    }));
    ask(key, { saves: askedOf(key).saves - 1 });
    settle();
  };
  const end = (keep = true) => {
    const now = going.current;
    going.current = null;
    setHeld(false);
    if (!now) return;
    ask(now.key, { moving: null });
    if (keep && now.to !== now.from) void save({ ...now.name, [column.id]: now.to });
    else settle();
  };
  // Its column, or the whole table, can go away under the pointer.
  useEffect(() => () => void (going.current && ask(going.current.key, { moving: null })), []);

  return (
    <div
      ref={grip}
      className={cn("rsz", held && "on")}
      role="separator"
      aria-orientation="vertical"
      aria-label={`Width of ${column.name || "Untitled"}`}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={seen ?? width ?? min}
      tabIndex={0}
      // Or the press starts a drag of the whole header. Cancelling pointerdown does not stop that.
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        if (going.current) end(); // An arrow key is still down: its steps are saved, and the drag begins from there.
        start(event.clientX);
        if (!going.current) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setHeld(true);
      }}
      onPointerMove={(event) => {
        const now = going.current;
        if (held && now && now.from + event.clientX - now.x !== now.to) go(now.from + event.clientX - now.x);
      }}
      onPointerCancel={() => end(false)}
      onLostPointerCapture={() => end()}
      onDoubleClick={() => void save({ [column.id]: null })}
      onFocus={() => setSeen(wide(cell()))}
      // Held down, an arrow key makes many steps and one save.
      onKeyDown={(event) => {
        const by = { ArrowLeft: -16, ArrowRight: 16 }[event.key];
        if (!by) return;
        event.preventDefault();
        if (held) return;
        if (!going.current) start(0);
        if (going.current) go(going.current.to + by);
      }}
      onKeyUp={() => !held && end()}
      onBlur={() => !held && end()}
    />
  );
}

/** Link to database in the Type menu, with the other databases. Refused like Formula, with the reason under it. */
function LinkItem({ database, column, pick }: { database: string; column: Column; pick: (target: string) => void }) {
  const pages = useStore((state) => state.pages);
  const why = useId();
  const [label, icon] = TYPES.relation;
  const others = databasesOf(pages).flatMap((id) => (id === database ? [] : (livePage(id) ?? [])));
  const held = heldText(pages, database, column.id);
  if (others.length === 0 || held)
    return (
      <>
        <DropdownMenuItem icon={icon} aria-disabled aria-describedby={why} onSelect={(event) => event.preventDefault()}>
          {label}
        </DropdownMenuItem>
        <div id={why} className="gl why">
          {others.length === 0 ? (
            "There is no other database yet."
          ) : (
            <>
              {/* Formula's reason stands right above. */}
              <span aria-hidden="true">A link needs one too.</span>
              <span className="sr-only">A link needs an empty column. {held}</span>
            </>
          )}
        </div>
      </>
    );
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger icon={icon}>{label}</DropdownMenuSubTrigger>
      <DropdownMenuSubContent aria-label={label}>
        {others.map((page) => (
          <DropdownMenuItem key={page.id} icon={page.icon as IconName} onSelect={() => pick(page.id)}>
            {titleOf(page)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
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
