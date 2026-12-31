import { useState } from "react";
import type { Page } from "../api.ts";
import { ancestorsOf, childrenOf, pageById } from "../pages.ts";
import { foldQuery } from "../text.ts";
import { Icon } from "./icons.tsx";
import { focusRow, isDatabase, isFolder, movePage, set, titleOf, useStore } from "./store.ts";
import { Command, CommandInput, CommandItem, CommandList } from "./ui/command.tsx";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog.tsx";
import { ifLost } from "./ui/focus.ts";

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
        finalFocus={ifLost(() => focusRow(id))}
      >
        <DialogTitle className="sr-only">Move {titleOf(page)}</DialogTitle>
        <Command value={typed} onValueChange={setTyped}>
          <CommandInput autoFocus aria-label={`Move ${titleOf(page)} to`} placeholder={`Move ${titleOf(page)} to…`} />
          <CommandList aria-label="Places">
            {places.length === 0 && (
              <div className="nil" role="presentation">
                {query ? "No places match." : isFolder(page) ? "There is no other folder to move it to." : "There is nowhere else to move it."}
              </div>
            )}
            <div className="group" role="presentation">
              {places.slice(0, LISTED).map(({ place, name }) => {
                const path = place && ancestorsOf(pages, place).reverse().map(titleOf).join(" / ");
                return (
                  <CommandItem key={place?.id ?? "top"} value={place?.id ?? "top"} onClick={() => go(place?.id ?? null)}>
                    <Icon name={place?.icon ?? "up"} />
                    <div className="t">
                      <b className="cut">{name}</b>
                      {path && <span className="p cut">{path}</span>}
                    </div>
                  </CommandItem>
                );
              })}
            </div>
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
