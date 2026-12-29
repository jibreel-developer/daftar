import { useRef, useState } from "react";
import type { Page } from "../api.ts";
import { ancestorsOf, childrenOf, pageById } from "../pages.ts";
import { foldQuery } from "../text.ts";
import { Icon } from "./icons.tsx";
import { focusRow, isDatabase, isFolder, movePage, set, titleOf, useStore } from "./store.ts";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "./ui/command.tsx";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog.tsx";

/** Whether the engine lets a page or folder go inside `parent`, or to the top level for null. */
export const canGoInside = (pages: readonly Page[], page: Page, parent: Page | null) =>
  parent === null ||
  (!isDatabase(parent) && (!isFolder(page) || isFolder(parent)) && parent.id !== page.id && !ancestorsOf(pages, parent).includes(page));

/** Every page and folder in the order of the sidebar, without database rows. */
export const inOrder = (pages: readonly Page[]) => {
  const rows: Page[] = [];
  const next = [...childrenOf(pages, null)].reverse(); // A list, as pages can be thousands of levels deep.
  for (let page; (page = next.pop()); ) {
    rows.push(page);
    for (const each of [...childrenOf(pages, page.id)].reverse()) next.push(each);
  }
  return rows;
};
const LISTED = 100;

/** Asks where a page or folder goes. */
export function MoveDialog({ id }: { id: string }) {
  const pages = useStore((state) => state.pages);
  const [typed, setTyped] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const page = pageById(pages, id);
  if (!page) return null;
  const query = foldQuery(typed.trim());
  const places = [null, ...inOrder(pages)]
    .filter((place) => (place?.id ?? null) !== page.parent && canGoInside(pages, page, place))
    .map((place) => ({ place, name: place ? titleOf(place) : "Top level" }))
    .filter(({ name }) => foldQuery(name).includes(query));
  const go = async (parent: string | null) => {
    set({ dialog: null });
    await movePage(id, parent, null);
    setTimeout(() => focusRow(id)); // Its row is drawn anew.
  };
  return (
    <Dialog open onOpenChange={(open) => !open && set({ dialog: null })}>
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusRow(id);
        }}
      >
        <DialogTitle className="sr-only">Move {titleOf(page)}</DialogTitle>
        <Command label={`Move ${titleOf(page)} to`}>
          <CommandInput autoFocus placeholder={`Move ${titleOf(page)} to…`} value={typed} onValueChange={(next) => (setTyped(next), list.current?.scrollTo(0, 0))} />
          <CommandList ref={list} label="Places">
            <CommandEmpty>{query ? "No places match." : isFolder(page) ? "There is no other folder to move it to." : "There is nowhere else to move it."}</CommandEmpty>
            <CommandGroup>
              {places.slice(0, LISTED).map(({ place, name }) => {
                const path = place && ancestorsOf(pages, place).reverse().map(titleOf).join(" / ");
                return (
                  <CommandItem key={place?.id ?? "top"} value={place?.id ?? "top"} onSelect={() => go(place?.id ?? null)}>
                    <Icon name={place?.icon ?? "up"} />
                    <div className="t">
                      <b className="cut">{name}</b>
                      {path && <span className="p cut">{path}</span>}
                    </div>
                  </CommandItem>
                );
              })}
            </CommandGroup>
            {places.length > LISTED && (
              <p className="gl">
                The first {LISTED} of {places.length}. Type to find others.
              </p>
            )}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
