import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { columnOf, linkedRows, targetProblem, trashedLinks } from "../../links.ts";
import { isAlive, pageById, rowsOf } from "../../pages.ts";
import { foldQuery } from "../../text.ts";
import { isIme } from "../ime.ts";
import { getState, livePage, onLeave, openRow, setLink, titleOf, useStore } from "../store.ts";
import { IconButton } from "../ui/button.tsx";
import { Popover, PopoverAnchor, PopoverContent } from "../ui/popover.tsx";

type Cell = {
  row: string;
  /** The database whose row it is. */
  database: string;
  /** The id of its link column, which is the same on both sides. */
  column: string;
  anchor: HTMLElement;
};
type Request = Omit<Cell, "anchor"> & {
  /** Where the cell was. The picker stays there: a tick can move the cell in a sorted table, or take it away. */
  at: DOMRect;
  /** The CSS selector of the cell. Never the element itself: a change of its links may make a new one. */
  cell: string;
  /** The rows linked at that moment, those in the trash last. They stay first, so ticking moves nothing. */
  first: readonly string[];
  /** Which opening of a page it belongs to. */
  opened: number | undefined;
};

// One picker for every cell, outside the table, so that it stays when its cell does not.
let request: Request | null = null;
const listeners = new Set<() => void>();
const show = (next: Request | null) => {
  request = next;
  for (const listener of listeners) listener();
};

const sideOf = ({ row, database, column }: Omit<Cell, "anchor">) => {
  const [page, side] = [livePage(row), columnOf(getState().pages, database, column)];
  return page && side?.type === "relation" && !side.hidden ? { page, side } : null;
};
/** The linked rows, then the linked rows that are in the trash. */
const rowsLinked = ({ page, side }: NonNullable<ReturnType<typeof sideOf>>) => {
  const { pages } = getState();
  return [...linkedRows(pages, page, side).alive, ...trashedLinks(pages, page, side)];
};

/** Opens the picker of a link cell under `anchor`, or closes it when it is open there. */
export const openLinks = ({ anchor, ...link }: Cell) => {
  const { row, database, column } = link;
  const place = anchor.closest("#db") ? `#db [data-row="${CSS.escape(row)}"]` : anchor.closest("#panel") ? "#panel .props" : "#view .props";
  const cell = `${place} [data-col="${CSS.escape(column)}"]`;
  if (request?.cell === cell) return show(null);
  const found = sideOf(link);
  if (!found || getState().locked) return;
  show({ row, database, column, cell, at: anchor.getBoundingClientRect(), first: rowsLinked(found).map((page) => page.id), opened: getState().open?.opened });
};

/** A search or a filter hides the row once its matching link is gone. The search field, a cell or "Clear filters" is then the nearest place left. */
const focusBack = ({ cell }: Request, options?: FocusOptions) =>
  (document.querySelector<HTMLElement>(cell) ?? document.querySelector<HTMLElement>("#db-q, #db :is(td, .nil) :is(input, button)"))?.focus(options);

/** Mounted once. */
export function LinkPicker() {
  const current = useSyncExternalStore(
    (listener) => (listeners.add(listener), () => void listeners.delete(listener)),
    () => request,
  );
  return current && <Picker key={current.cell} current={current} />;
}

/** At most this many rows are listed. */
const LISTED = 50;

function Picker({ current }: { current: Request }) {
  const pages = useStore((state) => state.pages);
  const opened = useStore((state) => state.open?.opened);
  const [typed, setTyped] = useState("");
  /** The row last chosen with Enter in the search field. The focus is not on its box, so the change is said. */
  const [said, setSaid] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const box = useRef<HTMLDivElement>(null);
  /** The focus goes somewhere else, not back to the cell. */
  const away = useRef(false);
  const scrolled = useRef(false);
  const found = opened === current.opened ? sideOf(current) : null;

  // A click on another cell opens the picker there before this one hears of the click.
  const close = () => {
    if (request === current) show(null);
  };
  const gone = found === null;
  useEffect(() => {
    if (gone) close();
  }, [gone]);
  useEffect(() => {
    const cell = document.querySelector(current.cell);
    cell?.setAttribute("aria-expanded", "true");
    return () => cell?.removeAttribute("aria-expanded");
  });
  // The picker stands still, so once the table moves under it nobody can see whose links these are.
  // Opening it, or a tick that moves or hides rows, may scroll the table too: that shows within two frames, and does not count.
  const settling = useRef(true);
  useLayoutEffect(() => {
    settling.current = true;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => void (settling.current = false));
    });
    return () => cancelAnimationFrame(frame);
  }, [pages]);
  useEffect(() => {
    const moved = (event: Event) => {
      if (event.type === "scroll" && (settling.current || box.current?.contains(event.target as Node))) return;
      scrolled.current = true;
      close();
    };
    addEventListener("scroll", moved, { capture: true, passive: true });
    addEventListener("resize", moved);
    return () => {
      removeEventListener("scroll", moved, { capture: true });
      removeEventListener("resize", moved);
    };
  }, [current]);
  // ⌘K and ⌘N close it, and what they open takes the focus.
  useEffect(
    () =>
      onLeave(() => {
        away.current = true;
        close();
        return true;
      }),
    [current],
  );
  if (!found) return null;

  const { page, side } = found;
  const target = pageById(pages, side.target ?? null);
  const name = target ? titleOf(target) : "Untitled";
  const problem = targetProblem(pages, side.target);
  const linked = new Set(rowsLinked(found).map((each) => each.id));
  const before = new Set(current.first);
  const rows = problem
    ? []
    : [
        ...current.first.flatMap((id) => pageById(pages, id) ?? []).filter((each) => each.parent === side.target),
        ...rowsOf(pages, side.target!).filter((each) => !before.has(each.id)),
      ];
  const query = foldQuery(typed);
  const matching = query ? rows.filter((each) => foldQuery(titleOf(each)).includes(query)) : rows;
  const last = said === null ? null : pageById(pages, said);

  const change = (other: string, on: boolean) => void setLink(page.id, side, other, on);
  const open = (id: string, byKey: boolean) => {
    if (getState().locked) return;
    away.current = true;
    close();
    // The button that had the focus is gone. After a click nobody expects the caret in a title.
    void openRow(id, byKey ? "title" : undefined);
  };
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isIme(event.nativeEvent)) return;
    const at = document.activeElement as HTMLElement;
    const field = event.currentTarget.querySelector("input");
    if (!field) return;
    const by = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (by) {
      // One stop in each row: its box, or Remove. Tab goes to Open too.
      const stops = [field, ...event.currentTarget.querySelectorAll<HTMLElement>("li input, li.gone button")];
      const now = stops.findIndex((each) => each === at || each.closest("li")?.contains(at));
      stops[(Math.max(now, 0) + by + stops.length) % stops.length]!.focus();
    } else if (event.key === "Enter") {
      if (at instanceof HTMLButtonElement && !event.repeat) return;
      // Held down since the cell, Enter must not change a link. Nor does it take the first row before anything is typed.
      if (!event.repeat && at !== field) at.click();
      else if (!event.repeat && query) {
        const first = list.current!.querySelector<HTMLInputElement>("li:first-child input");
        if (first && !first.checked) first.click(); // Only adds: a name may be typed just to see whether it is linked.
        if (first) setSaid(first.value);
      }
    } else {
      // Typing on a row goes on in the search field.
      if (at !== field && event.key.length === 1 && event.key !== " " && !event.metaKey && !event.ctrlKey) field.focus();
      return;
    }
    event.preventDefault();
  };

  return (
    <Popover open onOpenChange={(open) => !open && close()}>
      <PopoverAnchor virtualRef={{ current: { getBoundingClientRect: () => current.at } }} />
      <PopoverContent
        ref={box}
        className="lkp links"
        aria-label={`${side.name || "Untitled"}, ${titleOf(page)}`}
        onKeyDown={keys}
        onOpenAutoFocus={(event) => {
          // See `.links[data-side="top"]`.
          const here = event.currentTarget as HTMLElement;
          here.style.setProperty("--opened", `${here.offsetHeight}px`);
        }}
        onInteractOutside={(event) => {
          if ((event.target as Element).closest(current.cell)) event.preventDefault(); // `openLinks` closes it.
          else away.current = true;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!away.current && document.activeElement === document.body) focusBack(current, { preventScroll: scrolled.current });
        }}
      >
        {problem ? (
          <p className="gl pb-2">{problem}</p>
        ) : (
          <>
            <input
              aria-label={`Search ${name}`}
              placeholder={`Search ${name}`}
              autoComplete="off"
              spellCheck={false}
              value={typed}
              onChange={(event) => {
                setTyped(event.target.value);
                setSaid(null);
                list.current!.scrollTop = 0;
              }}
            />
            {/* Without bullets WebKit tells VoiceOver it is no list, unless it has the role. */}
            <ul ref={list} role="list">
              {matching.slice(0, LISTED).map((each) => {
                const [title, on] = [titleOf(each), linked.has(each.id)];
                return isAlive(pages, each) ? (
                  <li key={each.id}>
                    <label className="mi" title={title}>
                      <input type="checkbox" value={each.id} checked={on} onChange={(event) => change(each.id, event.currentTarget.checked)} />
                      <span className="cut">{title}</span>
                    </label>
                    {on && <IconButton icon="out" label={`Open ${title}`} onClick={(event) => open(each.id, event.detail === 0)} />}
                  </li>
                ) : (
                  // Once removed it stays listed, so that no other Remove moves up under the pointer.
                  <li key={each.id} className="gone">
                    <span className="cut flex-1" title={title}>
                      {title}
                    </span>
                    <span className="text-muted">in the trash</span>
                    <button
                      type="button"
                      className={on ? "lk" : "text-muted"}
                      aria-label={`${on ? "Remove" : "Removed"} ${title}`}
                      aria-disabled={!on}
                      onClick={() => on && change(each.id, false)}
                    >
                      {on ? "Remove" : "Removed"}
                    </button>
                  </li>
                );
              })}
            </ul>
            {matching.length === 0 && <p className="gl pb-2">{query ? "No rows match." : `No rows in ${name} yet.`}</p>}
            {matching.length > LISTED && (
              <p className="gl pb-2">
                The first {LISTED} of {matching.length}. Type to find others.
              </p>
            )}
            <span className="sr-only" role="status">
              {last ? `${titleOf(last)}: ${linked.has(last.id) ? "linked" : "not linked"}` : query && `${matching.length} ${matching.length === 1 ? "row matches" : "rows match"}`}
            </span>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
