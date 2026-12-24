import { useLayoutEffect, useRef, useState } from "react";
import type { Page } from "../api.ts";
import { ancestorsOf, childrenOf, isAlive, pageById } from "../pages.ts";
import { SIDEBAR } from "../sidebar.ts";
import { cn } from "./cn.ts";
import { Icon } from "./icons.tsx";
import { isMac, shown } from "./keys.ts";
import {
  changeFolder,
  changePage,
  changeSettings,
  databaseOf,
  isDatabase,
  livePage,
  movePage,
  newDatabase,
  newPage,
  openPage,
  renamePage,
  set,
  setRenameEnd,
  titleOf,
  toggleExpanded,
  toggleSidebar,
  trashPage,
  useStore,
} from "./store.ts";
import { IconButton } from "./ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "./ui/menu.tsx";

const NO_DRAG = "electrobun-webkit-app-region-no-drag";

export function Sidebar() {
  const { look, theme, sidebarWidth } = useStore((state) => state.settings);
  const folder = useStore((state) => state.folder)!;
  const [width, setWidth] = useState(sidebarWidth);
  return (
    <aside id="side" aria-label="Sidebar" style={{ width }}>
      <div className="strip electrobun-webkit-app-region-drag">
        <IconButton icon="side" label="Hide sidebar" title={`Hide sidebar (${shown("⌘\\")})`} className={NO_DRAG} onClick={() => toggleSidebar(false)} />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton icon="compose" label="New page" title={`New page (${shown("⌘N")})`} className={NO_DRAG} />
          </DropdownMenuTrigger>
          <DropdownMenuContent aria-label="New page">
            <DropdownMenuItem icon="doc" onSelect={() => newPage()}>
              New page
            </DropdownMenuItem>
            <DropdownMenuItem icon="table" onSelect={() => newDatabase()}>
              New database
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="sec">
        <button type="button" id="find" onClick={() => set({ dialog: "search" })}>
          <Icon name="search" />
          <span>Search</span>
          <kbd>{shown("⌘K")}</kbd>
        </button>
      </div>
      <Tree />
      <div className="foot">
        <button type="button" className="fb" onClick={() => set({ dialog: "trash" })}>
          <Icon name="trash" />
          <span>Trash</span>
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" id="book" className="fb" title={folder}>
              <Icon name="folder" />
              <span className="cut">{folder.split(isMac ? "/" : /[\\/]/).at(-1)}</span>
              <Icon name="down" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" aria-label="Notebook">
            <DropdownMenuItem icon="folder" onSelect={() => changeFolder()}>
              Change folder…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Look</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={look} onValueChange={(next) => changeSettings({ look: next as typeof look })}>
              <DropdownMenuRadioItem value="teal">Teal</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="plum">Plum</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Theme</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={theme} onValueChange={(next) => changeSettings({ theme: next as typeof theme })}>
              <DropdownMenuRadioItem value="system">System</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="light">Light</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="dark">Dark</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <Grip width={width} setWidth={setWidth} />
    </aside>
  );
}

/** The sidebar's edge. Drag it, use the arrow keys, or double-click for the normal width. */
function Grip({ width, setWidth }: { width: number; setWidth: (width: number) => void }) {
  const [held, setHeld] = useState(false);
  const fit = (next: number) => Math.round(Math.min(SIDEBAR.max, Math.max(SIDEBAR.min, next)));
  const keep = (next: number) => {
    setWidth(next);
    changeSettings({ sidebarWidth: next });
  };
  return (
    <div
      id="grip"
      className={cn(held && "on")}
      role="separator"
      aria-orientation="vertical"
      aria-label="Sidebar width"
      aria-valuemin={SIDEBAR.min}
      aria-valuemax={SIDEBAR.max}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
        setHeld(true);
      }}
      onPointerMove={(event) => held && setWidth(fit(event.clientX))}
      onLostPointerCapture={() => {
        setHeld(false);
        keep(width);
      }}
      onDoubleClick={() => keep(SIDEBAR.initial)}
      onKeyDown={(event) => {
        const by = { ArrowLeft: -16, ArrowRight: 16 }[event.key];
        if (!by) return;
        event.preventDefault();
        keep(fit(width + by));
      }}
    />
  );
}

/** Where a dragged page would land: a line above or below a row, or the row itself. `end` is last at the top level. */
type Drop = { id: string; where: "above" | "inside" | "below"; end?: boolean };

function Tree() {
  const pages = useStore((state) => state.pages);
  const expanded = useStore((state) => state.expanded);
  const openId = useStore((state) => state.open?.id);
  const hereId = useStore((state) => databaseOf(livePage(state.open?.id ?? null))?.id); // A row is open: its database stands for it here.
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  const [focusRow, setFocusRow] = useState<string | null>(null);
  const nav = useRef<HTMLElement>(null);

  const favorites = pages.filter((page) => page.favorite && isAlive(pages, page));
  const top = childrenOf(pages, null);
  const keys = [...favorites.map((page) => `fav:${page.id}`), ...visible(pages, expanded).map((page) => `tree:${page.id}`)];
  // One row is in the Tab order; the arrow keys go to the others.
  const tabStop = focusRow && keys.includes(focusRow) ? focusRow : (keys.find((key) => key === `tree:${openId}` || key === `tree:${hereId}`) ?? keys[0]);

  const rowOf = (key: string | undefined) => key && nav.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(key)}"] .go`);
  const walk = (event: React.KeyboardEvent) => {
    const key = (event.target as HTMLElement).closest<HTMLElement>("[data-row]")?.dataset.row;
    if (!key || event.target instanceof HTMLInputElement) return;
    const at = keys.indexOf(key);
    const page = pageById(pages, key.slice(key.indexOf(":") + 1))!;
    const isOpen = key.startsWith("tree:") && expanded.has(page.id) && childrenOf(pages, page.id).length > 0;
    const go = (to: string | undefined) => rowOf(to) && (rowOf(to) as HTMLElement).focus();
    if (event.key === "ArrowDown") go(keys[at + 1]);
    else if (event.key === "ArrowUp") go(keys[at - 1]);
    else if (event.key === "ArrowRight" && key.startsWith("tree:") && childrenOf(pages, page.id).length > 0)
      isOpen ? go(keys[at + 1]) : toggleExpanded(page.id, true);
    else if (event.key === "ArrowLeft" && isOpen) toggleExpanded(page.id, false);
    else if (event.key === "ArrowLeft" && key.startsWith("tree:")) go(`tree:${page.parent}`);
    else return;
    event.preventDefault();
  };

  const canHold = (target: Page) =>
    dragged !== null && target.id !== dragged && !ancestorsOf(pages, target).some((each) => each.id === dragged);
  const dragOver = (event: React.DragEvent) => {
    if (!dragged) return;
    const row = (event.target as HTMLElement).closest<HTMLElement>("[data-row^=tree]");
    // The empty space below the tree is the end of it. Headings and favorites are no place to drop.
    const end = !row && event.clientY > nav.current!.lastElementChild!.getBoundingClientRect().bottom;
    const page = row ? pages.find((each) => `tree:${each.id}` === row.dataset.row) : end ? top.at(-1) : undefined;
    if (!page || !canHold(page)) return setDrop(null);
    event.preventDefault();
    const box = row?.getBoundingClientRect();
    const part = box ? (event.clientY - box.top) / box.height : 1;
    // Only rows go inside a database, so its middle is above or below.
    const where = part < (isDatabase(page) ? 0.5 : 0.28) ? "above" : part > (isDatabase(page) ? 0.5 : 0.72) ? "below" : "inside";
    // At the end, the line goes under the last row shown, which may be inside the last page.
    const id = end ? visible(pages, expanded).at(-1)!.id : page.id;
    if (drop?.id !== id || drop.where !== where || drop.end !== end) setDrop({ id, where, end });
  };
  const dropPage = (event: React.DragEvent) => {
    const page = drop && pageById(pages, drop.id);
    stopDrag(); // The moved row is drawn anew, so its own dragend may never come.
    if (!dragged || !page) return;
    event.preventDefault();
    if (drop.end) return void movePage(dragged, null, null);
    const inside = childrenOf(pages, page.id).filter((each) => each.id !== dragged);
    if (drop.where === "inside") void movePage(dragged, page.id, null);
    else if (drop.where === "above") void movePage(dragged, page.parent, page.id);
    else if (inside.length > 0 && expanded.has(page.id)) void movePage(dragged, page.id, inside[0]!.id);
    else {
      const beside = childrenOf(pages, page.parent).filter((each) => each.id !== dragged);
      void movePage(dragged, page.parent, beside[beside.indexOf(page) + 1]?.id ?? null);
    }
  };
  const stopDrag = () => {
    setDragged(null);
    setDrop(null);
  };

  const row = (page: Page, depth: number, list: "fav" | "tree") => {
    const key = `${list}:${page.id}`;
    return (
      <Row
        key={key}
        rowKey={key}
        page={page}
        depth={depth}
        current={page.id === openId ? "page" : page.id === hereId ? "true" : undefined}
        tabStop={key === tabStop}
        isRenaming={renaming === key}
        rename={(on) => {
          setRenaming(on ? key : null);
          if (!on) setTimeout(() => rowOf(key) && document.activeElement === document.body && (rowOf(key) as HTMLElement).focus());
        }}
        drag={
          list === "tree"
            ? {
                className: cn(page.id === dragged && "dragged", page.id === drop?.id && drop.where, page.id === drop?.id && drop.end && "end"),
                onDragStart: (event) => {
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("application/x-daftar-page", page.id);
                  setTimeout(() => setDragged(page.id)); // Changing the row now would cancel the drag.
                },
                onDragEnd: stopDrag,
              }
            : null
        }
      />
    );
  };
  const branch = (parent: string | null, depth: number) => (
    <ul>
      {childrenOf(pages, parent).map((page) => (
        <li key={page.id}>
          {row(page, depth, "tree")}
          {expanded.has(page.id) && childrenOf(pages, page.id).length > 0 && branch(page.id, depth + 1)}
        </li>
      ))}
    </ul>
  );
  return (
    <nav
      id="nav"
      ref={nav}
      aria-label="Pages"
      onKeyDown={walk}
      onFocus={(event) => setFocusRow((event.target as HTMLElement).closest<HTMLElement>("[data-row]")?.dataset.row ?? null)}
      onDragOver={dragOver}
      onDragLeave={({ currentTarget, clientX, clientY }) => {
        // Not relatedTarget: WebKit leaves it empty when the mouse only moves to another row.
        const { left, right, top, bottom } = currentTarget.getBoundingClientRect();
        if (clientX <= left || clientX >= right || clientY <= top || clientY >= bottom) setDrop(null);
      }}
      onDrop={dropPage}
    >
      {favorites.length > 0 && (
        <>
          <h2>Favorites</h2>
          <ul>
            {favorites.map((page) => (
              <li key={page.id}>{row(page, 0, "fav")}</li>
            ))}
          </ul>
        </>
      )}
      <h2>Pages</h2>
      {top.length > 0 ? branch(null, 0) : <p className="none">No pages yet</p>}
    </nav>
  );
}

/** The rows of the tree from top to bottom. */
const visible = (pages: readonly Page[], expanded: ReadonlySet<string>): Page[] => {
  const rows: Page[] = [];
  const next = [...childrenOf(pages, null)].reverse();
  for (let page; (page = next.pop()); ) {
    rows.push(page);
    if (expanded.has(page.id)) for (const each of [...childrenOf(pages, page.id)].reverse()) next.push(each);
  }
  return rows;
};

type DragProps = Pick<React.ComponentProps<"div">, "className" | "onDragStart" | "onDragEnd">;

function Row(props: {
  rowKey: string;
  page: Page;
  depth: number;
  current: "page" | "true" | undefined;
  tabStop: boolean;
  isRenaming: boolean;
  rename: (on: boolean) => void;
  drag: DragProps | null;
}) {
  const { page, depth, current, tabStop, isRenaming, rename, drag } = props;
  const pages = useStore((state) => state.pages);
  const isOpen = useStore((state) => state.expanded.has(page.id));
  const then = useRef(false); // Rename was chosen: the closing menu must not take the focus back.
  const inTree = drag !== null;
  const name = titleOf(page);
  const database = isDatabase(page);
  const tabIndex = tabStop ? 0 : -1;

  const beside = childrenOf(pages, page.parent);
  const at = beside.indexOf(page);
  const parent = pageById(pages, page.parent);
  const moves: Array<[label: string, run: (() => void) | null]> = [
    ["Up", at > 0 ? () => movePage(page.id, page.parent, beside[at - 1]!.id) : null],
    ["Down", at < beside.length - 1 ? () => movePage(page.id, page.parent, beside[at + 2]?.id ?? null) : null],
    ["Into the page above", at > 0 && !isDatabase(beside[at - 1]!) ? () => movePage(page.id, beside[at - 1]!.id, null) : null],
    [
      "Out of this page",
      parent
        ? () => {
            const above = childrenOf(pages, parent.parent);
            void movePage(page.id, parent.parent, above[above.indexOf(parent) + 1]?.id ?? null);
          }
        : null,
    ],
  ];
  return (
    <div
      {...drag}
      draggable={inTree && !isRenaming}
      data-row={props.rowKey}
      className={cn("row", current && inTree && "cur", drag?.className)}
      style={{ "--d": depth } as React.CSSProperties}
    >
      {inTree && childrenOf(pages, page.id).length > 0 ? (
        <button
          type="button"
          className="arr"
          tabIndex={-1}
          aria-expanded={isOpen}
          aria-label={`${isOpen ? "Close" : "Open"} ${name}`}
          onClick={() => toggleExpanded(page.id)}
        >
          <Icon name="right" />
        </button>
      ) : (
        <span className={inTree ? "w-[22px]" : "w-2"} style={{ flex: "none" }} />
      )}
      {isRenaming ? (
        <RenameField page={page} done={() => rename(false)} />
      ) : (
        <>
          <button type="button" className="go" tabIndex={tabIndex} aria-current={current} onClick={() => openPage(page.id)}>
            <Icon name={page.icon} />
            <span className="cut">{name}</span>
          </button>
          <div className="act">
            {inTree && !database && <IconButton icon="plus" label={`Add a page inside ${name}`} tabIndex={tabIndex} onClick={() => newPage(page.id)} />}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton icon="dots" label={`Menu for ${name}`} tabIndex={tabIndex} />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                onCloseAutoFocus={(event) => {
                  if (!then.current) return;
                  then.current = false;
                  event.preventDefault();
                  rename(true);
                }}
              >
                <DropdownMenuGroup>
                  <DropdownMenuItem icon="pencil" onSelect={() => void (then.current = true)}>
                    Rename
                  </DropdownMenuItem>
                  <DropdownMenuItem icon="star" onSelect={() => changePage(page.id, { favorite: !page.favorite })}>
                    {page.favorite ? "Remove from favorites" : "Add to favorites"}
                  </DropdownMenuItem>
                  {!database && !databaseOf(page) && (
                    <DropdownMenuItem icon="table" onSelect={() => newDatabase(page.id)}>
                      Add a database inside
                    </DropdownMenuItem>
                  )}
                  {inTree && moves.some(([, run]) => run) && (
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger icon="up">Move</DropdownMenuSubTrigger>
                      <DropdownMenuSubContent>
                        {moves.map(([label, run]) => (
                          <DropdownMenuItem key={label} disabled={!run} onSelect={() => run?.()}>
                            {label}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                  )}
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem icon="trash" danger onSelect={() => trashPage(page.id)}>
                  Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </>
      )}
    </div>
  );
}

function RenameField({ page, done }: { page: Page; done: () => void }) {
  const field = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  const end = (keep: boolean, input = field.current!) => {
    if (finished.current) return;
    finished.current = true;
    const typed = input.value.trim();
    if (keep && typed !== page.title) renamePage(page.id, typed);
    done();
  };
  useLayoutEffect(() => {
    const input = field.current!;
    input.select();
    const keep = () => end(true, input);
    setRenameEnd(keep);
    return () => {
      setRenameEnd(null);
      keep(); // Taken away while typing, for example with the sidebar. No blur comes then.
    };
  }, []);
  return (
    <input
      ref={field}
      autoFocus
      aria-label="Page name"
      defaultValue={page.title}
      spellCheck={false}
      onBlur={() => end(true)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Enter") end(true);
        else if (event.key === "Escape") end(false);
        event.stopPropagation();
      }}
    />
  );
}
