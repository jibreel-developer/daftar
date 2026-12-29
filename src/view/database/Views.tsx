import { memo, useMemo, useRef, useState } from "react";
import type { Cell, Choice, Column, DatabaseSchema, Page, Tab } from "../../api.ts";
import type { Result } from "../../formula.ts";
import type { Side } from "../../links.ts";
import { cn } from "../cn.ts";
import { Icon } from "../icons.tsx";
import { editSchema, getState, livePage, newRow, openRow, setCell, titleOf, trashPage, useStore } from "../store.ts";
import { IconButton } from "../ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/menu.tsx";
import { LinkNames, Pill } from "./Cells.tsx";
import type { View } from "./Database.tsx";
import { byColumn, cellOf, dayText, filtersOf, iso, type Links, linksOf, numberText, resultsOf, resultText, sameLinks, sameResults, schemaOf, shownColumns } from "./data.ts";

/** `cleared` empties Search rows, which a new row would not match. */
type Props = {
  database: Page;
  schema: DatabaseSchema;
  rows: readonly Page[];
  cleared: () => void;
};
const useCurrent = () => useStore((state) => (state.panel && !state.narrow ? state.open?.id : null));

/** Changes one tab's settings as saved when the change gets its turn. */
export const editTab = (database: string, view: View, change: (tab: Tab) => Partial<Tab>) =>
  editSchema(database, (now) => ({ ...now, tabs: { ...now.tabs, [view]: { ...now.tabs[view], ...change(now.tabs[view]) } } }));

/**
 * Adds a row the tab still shows: each filtered column takes its first ticked value.
 * A formula's value cannot be given, so its filter is cleared. `set` wins over the filter. Its id, or null.
 */
export const addRow = async (database: string, view: View, set: Record<string, Cell> = {}) => {
  const schema = schemaOf(livePage(database));
  const values: Record<string, Cell> = {};
  const formulas: string[] = [];
  if (schema && schema !== "unreadable")
    for (const [column, ticked] of filtersOf(getState().pages, database, schema, schema.tabs[view])) {
      if (column.type === "formula") formulas.push(column.id);
      else values[column.id] = column.type === "multi" ? [ticked[0] as string] : ticked[0]!;
    }
  // Not awaited: the row takes its turn right after it, and both belong to the notebook that is open now.
  if (formulas.length) void editTab(database, view, (now) => ({ filter: Object.fromEntries(Object.entries(now.filter).filter(([id]) => !formulas.includes(id))) }));
  const row = await newRow(database);
  if (row) for (const [column, value] of Object.entries({ ...values, ...set })) void setCell(row, column, value);
  return row;
};

/** Adds a row with one value set, and opens it. */
const addWith = async (database: string, view: View, column: string, value: string | null, cleared: () => void) => {
  cleared();
  const row = await addRow(database, view, { [column]: value });
  if (row) void openRow(row, "title");
};

/** Adds the missing column and makes the tab use it. */
const addColumn = (database: string, view: "board" | "calendar", column: Column) =>
  editSchema(database, (now) => ({
    ...now,
    columns: [...now.columns, column],
    tabs: { ...now.tabs, [view]: { ...now.tabs[view], by: column.id } },
  }));

const Missing = ({ text, add, onAdd }: { text: string; add: string; onAdd: () => void }) => (
  <div className="nil">
    <p className="mb-2">{text}</p>
    <button type="button" className="lk" onClick={onAdd}>
      {add}
    </button>
  </div>
);

/* ---------- board ---------- */

/** The card being dragged. Kept here, as the sidebar does: WebKit hides a custom type from dataTransfer while the drag is on. */
let draggedRow: string | null = null;

export function Board({ database, schema, rows, cleared }: Props) {
  const tab = schema.tabs.board;
  const column = byColumn(schema, tab, "select");
  const current = useCurrent();
  const pages = useStore((state) => state.pages);
  const today = useStore((state) => state.today);
  // Cards show the first 3 filled values of these.
  const columns = shownColumns(pages, database.id, schema);
  const shown = useMemo(() => columns.filter((each) => each.type !== "title" && each.id !== column?.id), [columns, column]);
  const lanes = useMemo(() => {
    const by = new Map<string, Page[]>();
    if (!column) return by;
    for (const choice of column.choices ?? []) by.set(choice.id, []);
    by.set("", []);
    for (const row of rows) {
      const value = cellOf(row, column) as string | null;
      (by.get(value ?? "") ?? by.get("")!).push(row);
    }
    return by;
  }, [rows, column]);

  if (!column)
    return (
      <Missing
        text="There is no Select column to group rows by."
        add="Add a Status column"
        onAdd={() =>
          void addColumn(database.id, "board", {
            id: crypto.randomUUID(),
            name: "Status",
            type: "select",
            choices: [
              { id: crypto.randomUUID(), label: "To do", colour: "grey" },
              { id: crypto.randomUUID(), label: "Doing", colour: "blue" },
              { id: crypto.randomUUID(), label: "Done", colour: "green" },
            ],
          })
        }
      />
    );
  // A filter on this column shows only its ticked lanes.
  const ticked = tab.filter[column.id];
  const choices = (column.choices ?? []).filter((choice) => !ticked?.length || ticked.includes(choice.id));
  const empty = `No ${column.name || "value"}`;
  const all: [string, Choice | null][] = [
    ...choices.map((choice) => [choice.id, choice] as [string, Choice]),
    ...(ticked?.length ? [] : [["", null] as [string, null]]),
  ];
  const n = all.length;
  return (
    <div className="scx" style={{ flex: 1 }}>
      <div
        className="board"
        style={{ "--n": Math.max(n, 1), "--lane-max": n < 4 ? "300px" : "1fr" } as React.CSSProperties}
      >
        {all.map(([id, choice]) => (
          <Lane
            key={id}
            database={database.id}
            cleared={cleared}
            column={column}
            choice={choice}
            empty={empty}
            rows={lanes.get(id) ?? []}
            shown={shown}
            current={current}
            pages={pages}
            today={today}
          />
        ))}
      </div>
    </div>
  );
}

function Lane(props: {
  cleared: () => void;
  database: string;
  column: Column;
  choice: Choice | null;
  empty: string;
  rows: readonly Page[];
  shown: readonly Side[];
  current: string | null | undefined;
  pages: readonly Page[];
  today: string;
}) {
  const { database, column, choice, empty, rows, shown, current, cleared, pages, today } = props;
  const [over, setOver] = useState(false);
  const label = choice?.label ?? empty;
  const value = choice?.id ?? null;
  const formulas = shown.filter((each) => each.type === "formula");
  const add = () => void addWith(database, "board", column.id, value, cleared);
  return (
    <section
      className={cn("lane", over && "over")}
      aria-label={label}
      onDragEnter={(event) => draggedRow && event.preventDefault()}
      onDragOver={(event) => {
        if (!draggedRow) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setOver(true);
      }}
      onDragLeave={({ currentTarget, clientX, clientY }) => {
        // Not relatedTarget: WebKit leaves it empty when the mouse only moves to another card.
        const { left, right, top, bottom } = currentTarget.getBoundingClientRect();
        if (clientX <= left || clientX >= right || clientY <= top || clientY >= bottom) setOver(false);
      }}
      onDrop={(event) => {
        setOver(false);
        const id = draggedRow;
        draggedRow = null; // The card is drawn anew in its lane, so its own dragend may never come.
        if (!id) return;
        event.preventDefault();
        if (!rows.some((row) => row.id === id)) void setCell(id, column.id, value);
      }}
    >
      <h2>
        {choice ? <Pill choice={choice} /> : <span className="cut">{empty}</span>}
        <span className="count">{rows.length}</span>
        <IconButton icon="plus" label={`Add to ${label}`} onClick={add} />
      </h2>
      {rows.map((row) => (
        <Card key={row.id} row={row} column={column} shown={shown} results={resultsOf(pages, row, formulas, today)} links={linksOf(pages, row, shown)} current={row.id === current} />
      ))}
      <button type="button" className="new" aria-label={`New in ${label}`} onClick={add}>
        <Icon name="plus" />
        New
      </button>
    </section>
  );
}

/** This year goes without saying. */
const shortDay = (text: string) => text.replace(` ${new Date().getFullYear()}`, "");
/** Like the typed values: an empty result and a No are left out, a Yes shows the column's name. */
const shownResult = (column: Column, result: Result) => {
  if (result.kind === "empty" || (result.kind === "bool" && !result.yes)) return null;
  const text = resultText(result);
  const words = result.kind === "bool" ? column.name || "Untitled" : result.kind === "date" ? shortDay(text) : text;
  if (result.kind !== "error" && !result.note) return words;
  return (
    <span className={cn("cut", result.kind === "error" && "wrong")} title={result.note ? `${text}, ${result.note}` : text}>
      {words}
      {result.note && (
        <>
          <Icon name="info" />
          <span className="sr-only">, {result.note}</span>
        </>
      )}
    </span>
  );
};

/** What a card shows for one value, or null when it is empty. */
const shownValue = (row: Page, column: Column, result: Result | undefined, links: Links | undefined) => {
  if (result) return shownResult(column, result);
  // Before the stored value: the other side of a link stores nothing, and ids of rows that are gone are no links.
  if (links) return links.count > 0 ? <LinkNames links={links} /> : null;
  const value = cellOf(row, column);
  if (value === null || value === "" || value === false || (Array.isArray(value) && value.length === 0)) return null;
  switch (column.type) {
    case "select":
    case "multi": {
      const ids = Array.isArray(value) ? value : [value];
      const chosen = (column.choices ?? []).filter((choice) => ids.includes(choice.id));
      return chosen.length ? chosen.map((choice) => <Pill key={choice.id} choice={choice} />) : null;
    }
    case "date":
      return shortDay(dayText(value as string));
    case "number":
      return numberText(value as number, column);
    case "checkbox":
      return column.name || "Checked";
    default:
      return String(value);
  }
};

type CardProps = { row: Page; column: Column; shown: readonly Side[]; results: readonly Result[]; links: ReadonlyMap<string, Links>; current: boolean };
/** Each edit brings a whole new page list; a card draws again only when its own values, its results, its links or the columns changed. */
const Card = memo(
  function Card({ row, column, shown, results, links, current }: CardProps) {
    const name = titleOf(row);
    const values = [];
    let formulas = 0;
    for (const each of shown) {
      const value = shownValue(row, each, each.type === "formula" ? results[formulas++] : undefined, links.get(each.id));
      if (value !== null)
        values.push(
          <span key={each.id} className={each.type === "select" || each.type === "multi" ? undefined : "chip"}>
            {typeof value === "string" ? <span className="cut">{value}</span> : value}
          </span>,
        );
      if (values.length === 3) break;
    }
    const value = cellOf(row, column) as string | null;
    const moved = useRef(false);
    const [dragged, setDragged] = useState(false);
    // A 2,000-card board mounts one plain button per card; the menu is made on first use.
    const [menu, setMenu] = useState(false);
    const label = `Move or delete ${name}`;
    return (
      <article
        className={cn("card", current && "cur", dragged && "drag")}
        data-id={row.id}
        draggable
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("application/x-daftar-row", row.id); // WebKit does not start a drag without data.
          draggedRow = row.id;
          setTimeout(() => setDragged(true)); // After the drag image is taken, so that it is not faded.
        }}
        onDragEnd={() => {
          draggedRow = null;
          setDragged(false);
        }}
      >
        <button type="button" className="o" onClick={() => void openRow(row.id)}>
          <strong>{name}</strong>
          {values.length > 0 && <span className="m">{values}</span>}
        </button>
        {!menu ? (
          <IconButton icon="dots" label={label} aria-haspopup="menu" aria-expanded={false} onClick={() => setMenu(true)} />
        ) : (
          <DropdownMenu defaultOpen>
            <DropdownMenuTrigger asChild>
              <IconButton icon="dots" label={label} />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              aria-label={label}
              onCloseAutoFocus={(event) => {
                if (moved.current) event.preventDefault(); // It goes to the card in its new lane once it is there.
              }}
            >
              <DropdownMenuLabel>Move to</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={value ?? ""}
                onValueChange={async (next) => {
                  moved.current = true;
                  await setCell(row.id, column.id, next || null);
                  moved.current = false;
                  requestAnimationFrame(() => document.querySelector<HTMLElement>(`.card[data-id="${row.id}"] .ib`)?.focus());
                }}
              >
                {column.choices?.map((choice) => (
                  <DropdownMenuRadioItem key={choice.id} value={choice.id}>
                    <Pill choice={choice} />
                  </DropdownMenuRadioItem>
                ))}
                <DropdownMenuRadioItem value="">No {column.name || "value"}</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem icon="trash" danger onSelect={() => void trashPage(row.id)}>
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </article>
    );
  },
  (a, b) => a.row.props === b.row.props && a.row.title === b.row.title && a.column === b.column && a.shown === b.shown && a.current === b.current && sameResults(a.results, b.results) && sameLinks(a.links, b.links),
);

/* ---------- calendar ---------- */

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
/** The month each calendar shows, for this session. */
const months = new Map<string, [year: number, month: number]>();
const thisMonth = (): [number, number] => [new Date().getFullYear(), new Date().getMonth()];

export function Calendar({ database, schema, rows, cleared }: Props) {
  const column = byColumn(schema, schema.tabs.calendar, "date");
  const current = useCurrent();
  const [[year, month], setShown] = useState(() => months.get(database.id) ?? thisMonth());
  const show = (next: [number, number]) => {
    months.set(database.id, next);
    setShown(next);
  };
  // Chips take the colour of the row's first Select value.
  const colour = schema.columns.find((each) => each.type === "select");
  const byDay = useMemo(() => {
    const by = new Map<string, Page[]>();
    if (!column) return by;
    for (const row of rows) {
      const day = cellOf(row, column) as string | null;
      if (day) by.set(day, [...(by.get(day) ?? []), row]);
    }
    return by;
  }, [rows, column]);

  if (!column)
    return (
      <Missing
        text="There is no Date column to place rows by."
        add="Add a date column"
        onAdd={() =>
          void addColumn(database.id, "calendar", {
            id: crypto.randomUUID(),
            name: "Date",
            type: "date",
          })
        }
      />
    );
  const first = new Date(year, month, 1);
  const lead = (first.getDay() + 6) % 7;
  const weeks = Math.ceil((lead + new Date(year, month + 1, 0).getDate()) / 7);
  const today = iso(new Date());
  const move = (by: number) => {
    const to = new Date(year, month + by, 1);
    show([to.getFullYear(), to.getMonth()]);
  };
  return (
    <>
      <div className="mon">
        <h2 aria-live="polite">
          {first.toLocaleDateString("en-GB", {
            month: "long",
            year: "numeric",
          })}
        </h2>
        <IconButton icon="left" label="Previous month" onClick={() => move(-1)} />
        <button type="button" className="btn" onClick={() => show(thisMonth())}>
          Today
        </button>
        <IconButton icon="right" label="Next month" onClick={() => move(1)} />
      </div>
      <div className="scx" style={{ flex: 1 }}>
        <table className="cal">
          <thead>
            <tr>
              {DAYS.map((day) => (
                <th key={day} scope="col">
                  {day}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: weeks }, (_, week) => (
              <tr key={week}>
                {DAYS.map((_, at) => {
                  const date = new Date(year, month, 1 - lead + week * 7 + at);
                  const day = iso(date);
                  const out = date.getMonth() !== month;
                  return (
                    <td key={day} className={cn(out && "out")}>
                      <span className="sr-only">
                        {date.toLocaleDateString("en-GB", {
                          weekday: "long",
                          day: "numeric",
                          month: "long",
                          year: "numeric",
                        })}
                        {out && ", other month"}
                        {day === today && ", today"}
                      </span>
                      <div className="dh">
                        <IconButton
                          icon="plus"
                          label={`Add on ${dayText(day)}`}
                          onClick={() => void addWith(database.id, "calendar", column.id, day, cleared)}
                        />
                        <span className={cn(day === today && "now")} aria-hidden="true">
                          <time dateTime={day}>{date.getDate()}</time>
                        </span>
                      </div>
                      {byDay.get(day)?.map((row) => (
                        <Chip key={row.id} row={row} colour={colour} current={row.id === current} />
                      ))}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

const Chip = memo(
  function Chip({ row, colour, current }: { row: Page; colour: Column | undefined; current: boolean }) {
    const value = colour && cellOf(row, colour);
    const choice = colour?.choices?.find((each) => each.id === value);
    const name = titleOf(row);
    return (
      <button
        type="button"
        className={cn("ev", current && "cur")}
        data-c={choice?.colour}
        title={choice ? `${name} (${choice.label})` : name}
        aria-label={choice ? `${name}, ${choice.label}` : name}
        onClick={() => void openRow(row.id)}
      >
        {name}
      </button>
    );
  },
  (a, b) => a.row.props === b.row.props && a.row.title === b.row.title && a.colour === b.colour && a.current === b.current,
);
