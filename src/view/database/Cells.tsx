import { useEffect, useRef, useState, type ComponentProps, type KeyboardEvent, type MouseEvent, type ReactElement, type ReactNode } from "react";
import type { Choice, Column, Page } from "../../api.ts";
import type { Result } from "../../formula.ts";
import { linkedRows, type Side } from "../../links.ts";
import { cn } from "../cn.ts";
import { Icon, type IconName } from "../icons.tsx";
import { isIme } from "../ime.ts";
import { followLink, getState, latestCell, openRow, renamePage, setCell, titleOf, toast, useStore } from "../store.ts";
import { IconButton } from "../ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/menu.tsx";
import { cellOf, dayText, iso, type Links, linksOf, numberText, readNumber, resultOf, resultText } from "./data.ts";
import { openLinks } from "./Links.tsx";

export const TYPES: Record<Column["type"], [name: string, icon: IconName]> = {
  title: ["Name", "text"],
  text: ["Text", "text"],
  number: ["Number", "hash"],
  select: ["Select", "status"],
  multi: ["Multi-select", "tags"],
  date: ["Date", "cal"],
  checkbox: ["Checkbox", "check"],
  url: ["URL", "link"],
  relation: ["Link to database", "out"],
  formula: ["Formula", "code"],
};

export const Pill = ({ choice }: { choice: Choice }) => (
  <span className="pill" data-c={choice.colour}>
    {choice.label}
  </span>
);

/** Where a cell is: a table row ("t") or the property list of an open row ("p"). The list says when a value is missing. */
type Area = "t" | "p";
/** `result`: what a Formula column shows. `links`: what a Link column shows. */
type Props = { row: Page; column: Column; area: Area; result?: Result | undefined; links?: Links | undefined };

const Empty = ({ area }: Props) => (area === "p" ? <span className="none">None</span> : null);
/** In the list, the mark of a value that is picked, not typed. */
const Opens = ({ area }: Props) => (area === "p" ? <Icon name="updown" className="opens" /> : null);
/** The same in the name of a cell. */
const missing = ({ area }: Props) => (area === "p" ? "none" : "empty");
const labelOf = ({ row, column }: Props) => `${column.name || "Untitled"}, ${titleOf(row)}`;

/**
 * Enter goes to the same column one row down, Escape puts the saved value back.
 * Either way the field loses the focus, which saves it.
 */
const keys = (stored: string) => (event: KeyboardEvent<HTMLInputElement>) => {
  if (isIme(event.nativeEvent)) return;
  const here = event.currentTarget;
  if (event.key === "Enter") {
    event.preventDefault();
    const same = [...(here.closest("tbody, dl")?.querySelectorAll<HTMLElement>(`[data-col="${here.dataset.col}"]`) ?? [])];
    const next = same[same.indexOf(here) + 1];
    if (next) next.focus();
    else here.blur();
  } else if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    here.value = here.dataset.was ?? stored;
    delete here.dataset.typed;
    here.blur();
  }
};

/** One cell, edited in place. The Name column is the row's title. */
export function CellEditor(props: Props) {
  const { row, column } = props;
  const label = labelOf(props);
  const value = cellOf(row, column);
  const [folder] = useState(() => getState().folder!); // A field may end after another project was opened.
  const save = (next: Parameters<typeof setCell>[2]) => void setCell(row.id, column.id, next, folder);
  /** May be newer than what this cell was drawn with. */
  const latest = () => latestCell(row.id, column);

  switch (column.type) {
    case "title":
    case "text":
    case "url": {
      const stored = typeof value === "string" ? value : "";
      const input = (
        <input
          key={stored}
          className="cell"
          data-col={column.id}
          aria-label={label}
          defaultValue={stored}
          placeholder={column.type === "title" ? "Untitled" : props.area === "p" ? "None" : ""}
          title={column.type === "title" ? stored : undefined}
          spellCheck={false}
          onKeyDown={keys(stored)}
          onBlur={(event) => {
            const next = event.currentTarget.value.trim();
            if (next === (latest() ?? "")) return;
            if (column.type === "title") renamePage(row.id, next, folder);
            else save(next === "" ? null : next);
          }}
        />
      );
      const link = /^[a-z][a-z0-9+.-]*:/i.test(stored) ? stored : `https://${stored}`;
      // Only web and mail links; the engine refuses anything else too.
      if (column.type !== "url" || (props.area === "p" && !stored) || !/^(https?|mailto):/i.test(link)) return input;
      return (
        <span className="url">
          {input}
          <IconButton icon="out" label={`Open ${stored}`} tabIndex={-1} onClick={() => followLink(link)} />
        </span>
      );
    }
    case "number": {
      const stored = typeof value === "number" ? value : null;
      const shown = stored === null ? "" : numberText(stored, column);
      return (
        <input
          // Not by a key, which makes a new field: a value that comes back would take away what is being typed.
          ref={(input) => {
            if (input && !(input === document.activeElement && document.hasFocus())) input.value = shown;
          }}
          className="cell"
          data-col={column.id}
          aria-label={label}
          inputMode="decimal"
          defaultValue={shown}
          placeholder={props.area === "p" ? "None" : ""}
          onFocus={(event) => {
            const now = latest();
            event.currentTarget.value = event.currentTarget.dataset.was = now === null ? "" : String(now);
            delete event.currentTarget.dataset.typed;
            event.currentTarget.select();
          }}
          onInput={(event) => void (event.currentTarget.dataset.typed = "")}
          onKeyDown={keys(stored === null ? "" : String(stored))}
          onBlur={(event) => {
            const { value: text, dataset } = event.currentTarget;
            const next = readNumber(text);
            event.currentTarget.value = shown;
            if (text === dataset.was && dataset.typed === undefined) return; // Only looked at. The cell may have changed since, and that stays.
            if (next !== null && !Number.isFinite(next)) toast(`${column.name || "This column"} takes numbers only, so it was left unchanged.`);
            else if (next !== latest()) save(next);
          }}
        />
      );
    }
    case "formula":
      return props.result ? <ResultCell {...props} result={props.result} label={label} /> : null;
    case "relation":
      return props.links ? <LinkCell {...props} links={props.links} label={label} /> : null;
    case "checkbox":
      return <Check {...props} checked={value === true} label={label} />;
    case "date":
      return <DateCell {...props} day={typeof value === "string" ? value : null} label={label} />;
    case "select":
    case "multi": {
      const ids = value === null ? [] : Array.isArray(value) ? value : [value as string];
      const chosen = (column.choices ?? []).filter((choice) => ids.includes(choice.id));
      return (
        <ChoiceMenu
          held={props.area === "p"}
          button={
            <button type="button" className="cell" data-col={column.id} aria-label={`${label}: ${chosen.map((each) => each.label).join(", ") || missing(props)}`}>
              {chosen.length ? <span className="pills">{chosen.map((each) => <Pill key={each.id} choice={each} />)}</span> : <Empty {...props} />}
              <Opens {...props} />
            </button>
          }
        >
          <DropdownMenuContent aria-label={column.name} {...(props.area === "p" && { align: "end", className: "held" })}>
            {column.choices?.length ? null : <p className="gl">No choices yet. Add them from the column menu.</p>}
            {column.type === "select" ? (
              <DropdownMenuRadioGroup value={ids[0] ?? ""} onValueChange={(id) => save(id)}>
                {column.choices?.map((choice) => (
                  <DropdownMenuRadioItem key={choice.id} value={choice.id}>
                    <Pill choice={choice} />
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            ) : (
              column.choices?.map((choice) => (
                <DropdownMenuCheckboxItem
                  key={choice.id}
                  checked={ids.includes(choice.id)}
                  onSelect={(event) => event.preventDefault()}
                  onCheckedChange={(on) => {
                    const others = [latest() ?? []].flat().filter((id) => id !== choice.id) as string[];
                    const next = on ? [...others, choice.id] : others;
                    save(next.length ? next : null);
                  }}
                >
                  <Pill choice={choice} />
                </DropdownMenuCheckboxItem>
              ))
            )}
            {/* A held menu keeps its height too, or it could have to open on the other side. */}
            {(chosen.length > 0 || (props.area === "p" && column.type === "multi" && !!column.choices?.length)) && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem icon="x" disabled={chosen.length === 0} onSelect={() => save(null)}>
                  Clear
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </ChoiceMenu>
      );
    }
  }
}

/**
 * The menu of a Select or Multi-select cell. `held`: it stays where it opened, while each tick changes the size of its button.
 * Radix hangs a menu from its button only, so the button answers with the place it had. Scrolling would part the two, so it closes the menu.
 */
function ChoiceMenu({ held, button, children }: { held: boolean; button: ReactElement; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const own = useRef<HTMLButtonElement>(null);
  const change = (next: boolean) => {
    const here = own.current!;
    if (held && next) {
      const at = here.getBoundingClientRect();
      here.getBoundingClientRect = () => at;
    } else Reflect.deleteProperty(here, "getBoundingClientRect");
    setOpen(next);
  };
  useEffect(() => {
    if (!held || !open) return;
    const close = (event: Event) => {
      if (event.type === "resize" || !(event.target as Element).closest("[role=menu]")) change(false);
    };
    addEventListener("wheel", close, { capture: true, passive: true });
    addEventListener("resize", close);
    return () => {
      removeEventListener("wheel", close, { capture: true });
      removeEventListener("resize", close);
    };
  }, [held, open]);
  return (
    <DropdownMenu open={open} onOpenChange={change}>
      <DropdownMenuTrigger ref={own} asChild>
        {button}
      </DropdownMenuTrigger>
      {children}
    </DropdownMenu>
  );
}

/** A formula's result: a field that only reads, so Tab, Enter and copying work as in the cells around it. */
function ResultCell(props: Props & { result: Result; label: string }) {
  const { column, area, result, label } = props;
  const text = resultText(result);
  const field = (
    <input
      className={cn("cell", result.kind === "error" && "wrong")}
      data-col={column.id}
      aria-label={`${label}: ${[text || missing(props), result.note].filter(Boolean).join(", ")}`}
      title={[text, result.note].filter(Boolean).join(", ") || undefined}
      readOnly
      value={text}
      placeholder={area === "p" ? "None" : ""}
      onKeyDown={keys(text)}
    />
  );
  if (!result.note) return field;
  // The list has room for the words; a table cell shows a mark, and the words are in its name and title.
  return area === "p" ? (
    <>
      {field}
      <p className="note" aria-hidden="true">
        {result.note}
      </p>
    </>
  ) : (
    <span className="noted">
      <Icon name="info" />
      {field}
    </span>
  );
}

/** How many links have no name in the cell. */
const moreThan = ({ names, count }: Links) => count - names.length;

/** The names are cut to fit, the number of the others always shows. */
export const LinkNames = ({ links }: { links: Links }) => (
  <>
    <span className="cut">{links.names.join(", ")}</span>
    {moreThan(links) > 0 && <span> +{moreThan(links)}</span>}
  </>
);

/** The names of the linked rows; a press opens the list to choose from. In the property list the names open their rows, and a button the list. */
function LinkCell({ row, column, area, links, label }: Props & { links: Links; label: string }) {
  const { names, count, problem } = links;
  const words = problem ?? (names.join(", ") + (moreThan(links) ? ` +${moreThan(links)} more` : "")); // "+1" as it is seen: a name must hold the words on the button.
  const pick = {
    "data-col": column.id,
    "aria-haspopup": "dialog",
    onClick: (event: MouseEvent<HTMLButtonElement>) => openLinks({ row: row.id, database: row.parent!, column: column.id, anchor: event.currentTarget }),
  } as const;
  if (area === "p") return <LinkList row={row} column={column} links={links} pick={pick} />;
  return (
    <button type="button" className="cell lnk" title={words || undefined} aria-label={`${label}: ${words || "empty"}`} {...pick}>
      {problem ? <span className="cut wrong">{problem}</span> : count > 0 ? <LinkNames links={links} /> : null}
    </button>
  );
}

function LinkList({ row, column, links, pick }: { row: Page; column: Side; links: Links; pick: ComponentProps<"button"> }) {
  const pages = useStore((state) => state.pages);
  return (
    <span className="linked">
      <span className="names">
        {links.problem ? <span className="wrong">{links.problem}</span> : links.count === 0 && <span className="none">None</span>}
        {linkedRows(pages, row, column).alive.slice(0, links.names.length).map((page) => (
          <button key={page.id} type="button" className="lk cut" title={titleOf(page)} onClick={(event) => void openRow(page.id, event.detail === 0 ? "title" : undefined)}>
            {titleOf(page)}
          </button>
        ))}
        {moreThan(links) > 0 && <span>+{moreThan(links)}</span>}
      </span>
      <IconButton icon="plus" label={`Edit links of ${column.name || "Untitled"}`} {...pick} />
    </span>
  );
}

function Check({ row, column, checked, label }: Props & { checked: boolean; label: string }) {
  const own = useRef<HTMLInputElement>(null);
  // Uncontrolled, so a click shows at once; the saved value wins when it comes back.
  useEffect(() => void (own.current!.checked = checked), [checked]);
  // When it could not be saved, `checked` may never have changed.
  const save = async (on: boolean) => {
    await setCell(row.id, column.id, on);
    if (own.current) own.current.checked = latestCell(row.id, column) === true;
  };
  return (
    <span className="cell chk">
      <input ref={own} type="checkbox" data-col={column.id} aria-label={label} defaultChecked={checked} onChange={(event) => void save(event.currentTarget.checked)} />
    </span>
  );
}

function DateCell(props: Props & { day: string | null; label: string }) {
  const { row, column, day, label } = props;
  const [editing, setEditing] = useState(false);
  const [folder] = useState(() => getState().folder!);
  const button = useRef<HTMLButtonElement>(null);
  const back = useRef(false);
  const changed = useRef(false);
  useEffect(() => {
    changed.current = false;
    if (!editing && back.current) button.current?.focus();
    back.current = false;
  }, [editing]);
  if (!editing)
    return (
      <button ref={button} type="button" className="cell" data-col={column.id} aria-label={`${label}: ${day ? dayText(day) : missing(props)}`} onClick={() => setEditing(true)}>
        {day ? dayText(day) : <Empty {...props} />}
        <Opens {...props} />
      </button>
    );
  /** Saves what the user changed, or what Enter confirms: an empty cell opens on today, which must not be saved by just looking. */
  const end = (input: HTMLInputElement | null, focus: boolean, confirmed = false) => {
    back.current = focus;
    setEditing(false);
    const next = input && (changed.current || confirmed) ? input.value || null : undefined;
    if (next !== undefined && next !== latestCell(row.id, column)) void setCell(row.id, column.id, next, folder);
  };
  return (
    <input
      className="cell"
      type="date"
      data-col={column.id}
      aria-label={label}
      // Empty, WebKit draws today in the segments but the value stays "", so typing a day alone never makes a date.
      // A real value makes every segment real.
      defaultValue={day ?? iso(new Date())}
      autoFocus
      ref={(input) => {
        try {
          input?.showPicker();
        } catch {}
      }}
      onChange={() => (changed.current = true)}
      onBlur={(event) => end(event.currentTarget, false)}
      onKeyDown={(event) => {
        if (isIme(event.nativeEvent) || (event.key !== "Enter" && event.key !== "Escape")) return;
        event.preventDefault();
        event.stopPropagation();
        end(event.key === "Enter" ? event.currentTarget : null, true, true);
      }}
    />
  );
}

/** The card of a row's properties. */
export function PropList({ row, columns }: { row: Page; columns: readonly Side[] }) {
  const pages = useStore((state) => state.pages);
  const today = useStore((state) => state.today);
  const shown = columns.filter((column) => column.type !== "title");
  if (shown.length === 0) return null;
  const links = linksOf(pages, row, shown);
  return (
    <dl className="sheet props">
      {shown.map((column) => (
        <div key={column.id}>
          <dt>
            <Icon name={TYPES[column.type][1]} />
            <span className="cut" title={column.name}>
              {column.name || "Untitled"}
            </span>
          </dt>
          <dd>
            <CellEditor
              row={row}
              column={column}
              area="p"
              result={column.type === "formula" ? resultOf(pages, row, column, today) : undefined}
              links={links.get(column.id)}
            />
          </dd>
        </div>
      ))}
    </dl>
  );
}
