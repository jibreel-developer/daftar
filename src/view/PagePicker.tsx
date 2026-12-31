import { useState, useSyncExternalStore } from "react";
import { isAlive } from "../pages.ts";
import { isIme } from "./ime.ts";
import type { Page } from "../api.ts";
import { PAGE_LINK, webAddress } from "./editor/schema.ts";
import { Icon } from "./icons.tsx";
import { foldQuery } from "../text.ts";
import { titleOf, useStore } from "./store.ts";
import { ifLost } from "./ui/focus.ts";
import { Popover, PopoverContent } from "./ui/popover.tsx";

/** A request to choose a page, or also a web address, next to some place in the editor. */
type Request = {
  at: () => DOMRect;
  label: string;
  web: boolean;
  /** Gets `page:<id>` or a web address. */
  pick: (href: string) => void;
  /** Runs after it closes, picked or not. */
  done: () => void;
};

let request: Request | null = null;
const listeners = new Set<() => void>();
const show = (next: Request | null) => {
  request = next;
  for (const listener of listeners) listener();
};
export const pickPage = (next: Request) => show(next);

export function PagePicker() {
  const current = useSyncExternalStore(
    (listener) => (listeners.add(listener), () => void listeners.delete(listener)),
    () => request,
  );
  return current && <Picker {...current} />;
}

const matching = (pages: readonly Page[], typed: string) =>
  pages
    .filter((page) => isAlive(pages, page) && page.kind !== "folder" && foldQuery(titleOf(page)).includes(foldQuery(typed)))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 6);

function Picker({ at, label, web, pick, done }: Request) {
  const pages = useStore((state) => state.pages);
  const [typed, setTyped] = useState("");
  const [anchor] = useState(() => ({ getBoundingClientRect: at }));
  const address = web ? webAddress(typed) : null;
  const found = matching(pages, typed);

  const choose = (href: string) => {
    show(null);
    pick(href);
    done();
  };
  const move = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (isIme(event.nativeEvent)) return;
    const stops = [...event.currentTarget.querySelectorAll<HTMLElement>("input, button")];
    const now = stops.indexOf(document.activeElement as HTMLElement);
    const by = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (by) stops[(now + by + stops.length) % stops.length]!.focus();
    else if (event.key === "Enter" && now === 0) stops[1]?.click();
    else return;
    event.preventDefault();
  };
  return (
    <Popover
      open
      onOpenChange={() => {
        show(null);
        ifLost(done)(); // Not when something took the focus, such as the search.
      }}
    >
      <PopoverContent anchor={anchor} className="lkp" aria-label={label} onKeyDown={move} finalFocus={false}>
        <input
          aria-label={label}
          placeholder={web ? "Paste a link or find a page" : "Find a page"}
          autoComplete="off"
          spellCheck={false}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
        />
        {address && (
          <button type="button" className="mi" onClick={() => choose(address)}>
            <Icon name="link" />
            <span className="cut">Link to {address}</span>
          </button>
        )}
        {found.map((page) => (
          <button key={page.id} type="button" className="mi" onClick={() => choose(PAGE_LINK + page.id)}>
            <Icon name={page.icon} />
            <span className="cut">{titleOf(page)}</span>
          </button>
        ))}
        {!address && found.length === 0 && <p className="gl pb-2">No pages found</p>}
      </PopoverContent>
    </Popover>
  );
}
