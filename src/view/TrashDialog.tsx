import { useState } from "react";
import type { Page } from "../api.ts";
import { ancestorsOf, insideOf } from "../pages.ts";
import { Icon } from "./icons.tsx";
import { deleteForever, isDatabase, isFolder, restorePage, set, titleOf, useStore } from "./store.ts";
import { Button, IconButton } from "./ui/button.tsx";
import { Confirm, Dialog, DialogClose, DialogContent, DialogTitle } from "./ui/dialog.tsx";

export function TrashDialog() {
  const pages = useStore((state) => state.pages);
  const [asking, setAsking] = useState<Page | null>(null);
  const trashed = pages.filter((page) => page.deletedAt !== null).sort((a, b) => b.deletedAt! - a.deletedAt!);
  const inside = (page: Page) => {
    const all = insideOf(pages, page.id); // Ones deleted on their own have their own line here.
    const folders = all.filter(isFolder).length;
    const some = (count: number, kind: string) => (count === 0 ? [] : [`${count} ${kind}${count === 1 ? "" : "s"}`]);
    const words = [...some(all.length - folders, isDatabase(page) ? "row" : "page"), ...some(folders, "folder")];
    return words.length === 0 ? "" : `${words.join(" and ")} inside`;
  };
  return (
    <Dialog open onOpenChange={(open) => !open && set({ dialog: null })}>
      <DialogContent>
        <div className="th">
          <DialogTitle>Trash</DialogTitle>
          <DialogClose asChild>
            <IconButton icon="x" label="Close trash" />
          </DialogClose>
        </div>
        {trashed.length === 0 ? (
          <div className="nil none">
            <Icon name="trash" />
            <p>Trash is empty. Deleted pages stay here until you delete them forever.</p>
          </div>
        ) : (
          <ul id="tl">
            {trashed.map((page) => {
              const detail = [ancestorsOf(pages, page).reverse().map(titleOf).join(" / "), inside(page)].filter(Boolean).join(" · ");
              return (
                <li key={page.id}>
                  <Icon name={page.icon} />
                  <div>
                    <span className="cut block">{titleOf(page)}</span>
                    {detail && <small className="cut">{detail}</small>}
                  </div>
                  <Button aria-label={`Restore ${titleOf(page)}`} onClick={() => restorePage(page.id)}>
                    Restore
                  </Button>
                  <Button className="bad" aria-label={`Delete forever: ${titleOf(page)}`} onClick={() => setAsking(page)}>
                    Delete forever
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        {asking && (
          <Confirm
            title={`Delete ${titleOf(asking)} forever?`}
            detail={`${inside(asking) ? `This also deletes the ${inside(asking)}. ` : ""}You cannot undo this.`}
            action="Delete forever"
            onConfirm={() => deleteForever(asking.id)}
            onClose={() => setAsking(null)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
