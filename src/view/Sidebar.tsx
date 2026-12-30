import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import type { Page } from "../api.ts";
import { childrenOf, FOLDER_ICONS, isAlive, pageById } from "../pages.ts";
import { SIDEBAR } from "../sidebar.ts";
import { cn } from "./cn.ts";
import { Icon } from "./icons.tsx";
import { shown } from "./keys.ts";
import { canGoInside } from "./MoveDialog.tsx";
import { Switcher } from "./Projects.tsx";
import {
  changePage,
  changeSettings,
  databaseOf,
  getState,
  isDatabase,
  isFolder,
  livePage,
  movePage,
  newDatabase,
  newFolder,
  newPage,
  openPage,
  renamePage,
  set,
  setRenameEnd,
  titleOf,
  toggleExpanded,
  toggleSidebar,
  toggleSection,
  trashPage,
  useStore,
  type Section,
} from "./store.ts";
import { IconButton } from "./ui/button.tsx";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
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
  IconSubmenu,
} from "./ui/menu.tsx";

const NO_DRAG = "electrobun-webkit-app-region-no-drag";

export function Sidebar() {
  const { theme, sidebarWidth } = useStore((state) => state.settings);
  const folder = useStore((state) => state.folder);
  const from = useRef(folder);
  const leaving = useStore((state) => state.locked === "all"); // Another project can still be chosen below.
  /** The width while its edge is dragged. */
  const [held, hold] = useState<number | null>(null);
  const width = held ?? sidebarWidth;
  const wantsTheme = useRef(false);
  // Only once the menu is gone and has given the focus back: the panel would take that for a click elsewhere and close.
  const openTheme = () => {
    if (wantsTheme.current) setTimeout(() => set({ dialog: "theme" }));
    wantsTheme.current = false;
  };
  const editTheme = { icon: "palette", onSelect: () => void (wantsTheme.current = true), children: "Edit project theme…" } as const;
  return (
    <ContextMenu>
      <ContextMenuTrigger
        asChild
        // A field keeps the Mac's own menu with Cut, Copy and Paste.
        onContextMenuCapture={(event) => (event.target as HTMLElement).closest("input") && event.stopPropagation()}
        // Not on what has a use of its own, nor in a menu that was opened from here: React passes its events on to the sidebar.
        onContextMenu={(event) => {
          const at = event.target as HTMLElement;
          if (!event.currentTarget.contains(at) || at.closest("button, .row, .grips")) event.preventDefault();
        }}
      >
        <aside id="side" aria-label="Sidebar" style={{ width }}>
          <div className="strip electrobun-webkit-app-region-drag">
            <IconButton icon="side" label="Hide sidebar" title={`Hide sidebar (${shown("⌘\\")})`} className={NO_DRAG} onClick={() => toggleSidebar(false)} />
          </div>
          <div className="sec" inert={leaving}>
            <NewMenu>
              <button type="button" className="sb" title={`New page (${shown("⌘N")})`}>
                <Icon name="compose" />
                <span>New page</span>
              </button>
            </NewMenu>
            <button type="button" id="find" className="sb" onClick={() => set({ dialog: "search" })}>
              <Icon name="search" />
              <span>Search</span>
              <kbd>{shown("⌘K")}</kbd>
            </button>
          </div>
          <div className="tree" inert={leaving}>
            <Tree key={folder} from={from} />
          </div>
          <div className="sec" inert={leaving}>
            <button type="button" className="sb" onClick={() => set({ dialog: "trash" })}>
              <Icon name="trash" />
              <span>Trash</span>
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className="sb">
                  <Icon name="gear" />
                  <span>Settings</span>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" aria-label="Settings" onCloseAutoFocus={openTheme}>
                <DropdownMenuLabel>Theme</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={theme} onValueChange={(next) => changeSettings({ theme: next as typeof theme })}>
                  <DropdownMenuRadioItem value="system">System</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="light">Light</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="dark">Dark</DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem {...editTheme} />
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <Switcher width={width} />
          <Grip label="Sidebar width" limits={SIDEBAR} width={width} hold={hold} keep={(next) => void changeSettings({ sidebarWidth: next ?? SIDEBAR.initial })} />
        </aside>
      </ContextMenuTrigger>
      <ContextMenuContent aria-label="Sidebar" onCloseAutoFocus={openTheme}>
        <ContextMenuItem {...editTheme} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

function NewMenu({ children }: { children: ReactNode }) {
  const naming = useRef(false); // The closing menu must not take the focus from the new folder's name.
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent
        aria-label="New page"
        onCloseAutoFocus={(event) => {
          if (naming.current) event.preventDefault();
          naming.current = false;
        }}
      >
        <DropdownMenuItem icon="doc" onSelect={() => newPage()}>
          New page
        </DropdownMenuItem>
        <DropdownMenuItem icon="table" onSelect={() => newDatabase()}>
          New database
        </DropdownMenuItem>
        <DropdownMenuItem icon="folder" onSelect={() => ((naming.current = true), newFolder())}>
          New folder
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type GripProps = {
  label: string;
  limits: { min: number; max: number };
  width: number;
  /** On the left edge of what it makes wider, not on the right one. */
  left?: boolean;
  /** How wide there is room for now. */
  room?: () => number;
  /** Shows a width that is not saved yet. Null: the saved one again. */
  hold: (width: number | null) => void;
  /** Saves a width. Null: the normal one. */
  keep: (width: number | null) => void;
};
/** The edge of the sidebar, or of an open row's panel. Drag it, use the arrow keys, or double-click for the normal width. */
export function Grip({ label, limits, width, left = false, room = () => limits.max, hold, keep }: GripProps) {
  const [held, setHeld] = useState(false);
  /** The room there was when it got the focus: the box can be narrower than its width says. */
  const [most, setMost] = useState(limits.max);
  const from = useRef<{ x: number; width: number; max: number; to: number } | null>(null);
  const outward = left ? -1 : 1;
  const fit = (next: number, max: number) => Math.round(Math.max(limits.min, Math.min(limits.max, max, next)));
  /** Of the box it is in: a small window can hold that narrower than the width it was given. */
  const wide = (grip: HTMLElement) => Math.round(grip.parentElement!.getBoundingClientRect().width);
  const end = (save: boolean) => {
    const now = from.current;
    from.current = null;
    setHeld(false);
    if (save && now && now.to !== now.width) keep(now.to);
    hold(null);
  };
  return (
    <div
      className={cn("grips", NO_DRAG, left && "left", held && "on")}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={limits.min}
      aria-valuemax={limits.max}
      aria-valuenow={Math.min(width, most)}
      tabIndex={0}
      onFocus={() => setMost(room())}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
        const now = wide(event.currentTarget);
        from.current = { x: event.clientX, width: now, max: room(), to: now };
        setHeld(true);
      }}
      onPointerMove={({ clientX }) => {
        const now = from.current;
        if (now) hold((now.to = fit(now.width + (clientX - now.x) * outward, now.max)));
      }}
      onPointerCancel={() => end(false)}
      onLostPointerCapture={() => end(true)}
      onDoubleClick={() => keep(null)}
      onKeyDown={(event) => {
        const by = { ArrowLeft: -16, ArrowRight: 16 }[event.key];
        if (!by) return;
        event.preventDefault();
        const now = wide(event.currentTarget);
        const next = fit(now + by * outward, room());
        if (next !== now && !from.current) keep(next);
      }}
    />
  );
}

/** Where a dragged page would land: a line above or below a row, or the row itself. `end` is last at the top level. */
type Drop = { id: string; where: "above" | "inside" | "below"; end?: boolean };

/** `from` is the project whose pages it showed last. */
function Tree({ from }: { from: React.RefObject<string | null> }) {
  const pages = useStore((state) => state.pages);
  const expanded = useStore((state) => state.expanded);
  const folded = useStore((state) => state.folded);
  const openId = useStore((state) => state.open?.id);
  const hereId = useStore((state) => databaseOf(livePage(state.open?.id ?? null))?.id); // A row is open: its database stands for it here.
  const naming = useStore((state) => state.naming);
  const folder = useStore((state) => state.folder);
  const projects = useStore((state) => state.projects);
  const [dragged, setDragged] = useState<string | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  const [focusRow, setFocusRow] = useState<string | null>(null);
  const nav = useRef<HTMLElement>(null);

  // It comes in from the side where its project stands in the list. Not when the sidebar itself is shown again.
  useLayoutEffect(() => {
    const [was, now] = [from.current, folder].map((at) => projects.findIndex((each) => each.folder === at)) as [number, number];
    from.current = folder;
    if (was < 0 || now < 0 || was === now || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    nav.current!.animate({ translate: [now > was ? "100%" : "-100%", "0"] }, { duration: 220, easing: "cubic-bezier(0.23, 1, 0.32, 1)" });
  }, []);

  const favorites = pages.filter((page) => page.favorite && isAlive(pages, page));
  const top = childrenOf(pages, null);
  const keys = [
    ...(folded.has("Favorites") ? [] : favorites.map((page) => `fav:${page.id}`)),
    ...(folded.has("Pages") ? [] : visible(pages, expanded).map((page) => `tree:${page.id}`)),
  ];
  // One row is in the Tab order; the arrow keys go to the others.
  const tabStop = focusRow && keys.includes(focusRow) ? focusRow : (keys.find((key) => key === `tree:${openId}` || key === `tree:${hereId}`) ?? keys[0]);

  const rowOf = (key: string | undefined) => key && nav.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(key)}"] .go`);
  const walk = (event: React.KeyboardEvent) => {
    const key = (event.target as HTMLElement).closest<HTMLElement>("[data-row]")?.dataset.row;
    if (!key || event.target instanceof HTMLInputElement) return;
    const at = keys.indexOf(key);
    const page = pageById(pages, key.slice(key.indexOf(":") + 1))!;
    const holds = key.startsWith("tree:") && (isFolder(page) || childrenOf(pages, page.id).length > 0);
    const isOpen = holds && expanded.has(page.id);
    const go = (to: string | undefined) => rowOf(to) && (rowOf(to) as HTMLElement).focus();
    if (event.key === "ArrowDown") go(keys[at + 1]);
    else if (event.key === "ArrowUp") go(keys[at - 1]);
    else if (event.key === "ArrowRight" && holds) {
      if (!isOpen) toggleExpanded(page.id, true);
      else if (childrenOf(pages, page.id).length > 0) go(keys[at + 1]);
    }
    else if (event.key === "ArrowLeft" && isOpen) toggleExpanded(page.id, false);
    else if (event.key === "ArrowLeft" && key.startsWith("tree:")) go(`tree:${page.parent}`);
    else return;
    event.preventDefault();
  };

  /** Where the dragged page goes: inside what, and in front of what. */
  const placeOf = ({ id, where, end }: Drop): [parent: string | null, before: string | null] => {
    const page = pageById(pages, id)!;
    if (end) return [null, null];
    if (where === "inside") return [page.id, null];
    if (where === "above") return [page.parent, page.id];
    const inside = childrenOf(pages, page.id).filter((each) => each.id !== dragged);
    if (inside.length > 0 && expanded.has(page.id)) return [page.id, inside[0]!.id];
    const beside = childrenOf(pages, page.parent).filter((each) => each.id !== dragged);
    return [page.parent, beside[beside.indexOf(page) + 1]?.id ?? null];
  };
  const dragOver = (event: React.DragEvent) => {
    if (!dragged) return;
    const row = (event.target as HTMLElement).closest<HTMLElement>("[data-row^=tree]");
    // The empty space below the tree is the end of it. Headings and favorites are no place to drop.
    const end = !row && event.clientY > nav.current!.lastElementChild!.getBoundingClientRect().bottom;
    const hole = (event.target as HTMLElement).closest<HTMLElement>("[data-in]"); // The line in an open, empty folder.
    const page = row ? pageById(pages, row.dataset.row!.slice("tree:".length)) : hole ? pageById(pages, hole.dataset.in!) : end ? top.at(-1) : undefined;
    const moving = pageById(pages, dragged);
    if (!page || !moving || page.id === dragged) return setDrop(null);
    const box = row?.getBoundingClientRect();
    const part = box ? (event.clientY - box.top) / box.height : 1;
    // What it cannot go inside has no middle: that is above or below.
    const edge = canGoInside(pages, moving, page) ? 0.28 : 0.5;
    const where = hole ? "inside" : part < edge ? "above" : part >= 1 - edge ? "below" : "inside";
    // At the end, the line goes under the last row shown, which may be inside the last page.
    const id = end ? visible(pages, expanded).at(-1)!.id : page.id;
    const parent = placeOf({ id, where, end })[0];
    if (!canGoInside(pages, moving, parent === null ? null : pageById(pages, parent)!)) return setDrop(null);
    event.preventDefault();
    if (drop?.id !== id || drop.where !== where || drop.end !== end) setDrop({ id, where, end });
  };
  const dropPage = (event: React.DragEvent) => {
    stopDrag(); // The moved row is drawn anew, so its own dragend may never come.
    if (!dragged || !drop || !pageById(pages, drop.id)) return;
    event.preventDefault();
    void movePage(dragged, ...placeOf(drop));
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
        isRenaming={naming === key}
        rename={(on) => {
          set({ naming: on ? key : null });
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
          {expanded.has(page.id) &&
            (childrenOf(pages, page.id).length > 0
              ? branch(page.id, depth + 1)
              : isFolder(page) && (
                  <p className="none" data-in={page.id} style={{ "--d": depth + 1 } as React.CSSProperties}>
                    Empty
                  </p>
                ))}
        </li>
      ))}
    </ul>
  );
  const heading = (name: Section) => (
    <h2>
      <button
        type="button"
        className="fold"
        aria-expanded={!folded.has(name)}
        onClick={() => toggleSection(name)}
      >
        {name}
        <Icon name="down" />
      </button>
    </h2>
  );
  return (
    <nav
      id="nav"
      ref={nav}
      aria-label="Pages"
      onKeyDown={walk}
      onFocus={(event) => setFocusRow((event.target as HTMLElement).closest<HTMLElement>("[data-row]")?.dataset.row ?? null)}
      onDragEnter={dragOver}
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
          {heading("Favorites")}
          {!folded.has("Favorites") && (
            <ul>
              {favorites.map((page) => (
                <li key={page.id}>{row(page, 0, "fav")}</li>
              ))}
            </ul>
          )}
        </>
      )}
      {heading("Pages")}
      {folded.has("Pages") ? null : top.length > 0 ? branch(null, 0) : <p className="none">No pages yet</p>}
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
  const noTree = useStore((state) => state.folded.has("Pages"));
  const then = useRef<(() => void) | null>(null); // What takes the focus once the menu has closed.
  const inTree = drag !== null;
  const name = titleOf(page);
  const database = isDatabase(page);
  const folder = isFolder(page);
  const holds = inTree && (folder || childrenOf(pages, page.id).length > 0);
  const tabIndex = tabStop ? 0 : -1;

  const beside = childrenOf(pages, page.parent);
  const at = beside.indexOf(page);
  const parent = pageById(pages, page.parent);
  const moves: Array<[label: string, run: (() => void) | null]> = [
    ["Up", at > 0 ? () => movePage(page.id, page.parent, beside[at - 1]!.id) : null],
    ["Down", at < beside.length - 1 ? () => movePage(page.id, page.parent, beside[at + 2]?.id ?? null) : null],
    [`Into the ${at > 0 && isFolder(beside[at - 1]!) ? "folder" : "page"} above`, at > 0 && canGoInside(pages, page, beside[at - 1]!) ? () => movePage(page.id, beside[at - 1]!.id, null) : null],
    [
      `Out of this ${parent && isFolder(parent) ? "folder" : "page"}`,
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
      className={cn("row", current && (inTree || noTree) && "cur", drag?.className)}
      style={{ "--d": depth } as React.CSSProperties}
    >
      {holds ? (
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
        <span className="w-[22px] flex-none" />
      )}
      {isRenaming ? (
        <RenameField page={page} done={() => rename(false)} />
      ) : (
        <>
          <button
            type="button"
            className="go"
            tabIndex={tabIndex}
            aria-current={current}
            aria-expanded={folder ? isOpen : undefined}
            onClick={() => (folder ? toggleExpanded(page.id) : openPage(page.id))}
          >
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
                  event.preventDefault();
                  then.current();
                  then.current = null;
                }}
              >
                <DropdownMenuGroup>
                  <DropdownMenuItem icon="pencil" onSelect={() => void (then.current = () => rename(true))}>
                    Rename
                  </DropdownMenuItem>
                  {folder ? (
                    <>
                      <IconSubmenu icon={page.icon} icons={FOLDER_ICONS} choose={(icon) => changePage(page.id, { icon })} />
                      <DropdownMenuItem icon="folder" onSelect={() => ((then.current = () => {}), newFolder(page.id))}>
                        New folder
                      </DropdownMenuItem>
                    </>
                  ) : (
                    <DropdownMenuItem icon="star" onSelect={() => changePage(page.id, { favorite: !page.favorite })}>
                      {page.favorite ? "Remove from favorites" : "Add to favorites"}
                    </DropdownMenuItem>
                  )}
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
                  {inTree && (
                    <DropdownMenuItem icon="turn" onSelect={() => void (then.current = () => set({ dialog: { move: page.id } }))}>
                      Move to…
                    </DropdownMenuItem>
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
  const [folder] = useState(() => getState().folder!);
  const end = (keep: boolean, input = field.current!) => {
    if (finished.current) return;
    finished.current = true;
    const typed = input.value.trim();
    if (keep && typed !== page.title) renamePage(page.id, typed, folder);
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
      aria-label={isFolder(page) ? "Folder name" : "Page name"}
      placeholder="Untitled"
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
