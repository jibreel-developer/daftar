import { useEffect, useRef, useState } from "react";
import type { Hit } from "../api.ts";
import { ancestorsOf } from "../pages.ts";
import { Icon } from "./icons.tsx";
import { messageOf } from "./saver.ts";
import { getState, livePage, openPage, search, set, titleOf, useStore } from "./store.ts";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "./ui/command.tsx";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog.tsx";

/** Pages opened lately, then the ones edited lately. Not the one already on screen. */
const recentPages = (): Hit[] => {
  const { recent, pages, open } = getState();
  const edited = [...pages].sort((a, b) => b.updatedAt - a.updatedAt).map((page) => page.id);
  return [...new Set([...recent, ...edited])]
    .filter((id) => id !== open?.id && livePage(id)?.kind === "page")
    .slice(0, 7)
    .map((id) => ({ id, title: null, text: null }));
};

const Marked = ({ parts: [before, match, after] }: { parts: readonly [string, string, string] }) => (
  <>
    {before}
    <mark>{match}</mark>
    {after}
  </>
);

export function SearchDialog() {
  const pages = useStore((state) => state.pages);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ query: string; hits: readonly Hit[]; error?: string }>(() => ({ query: "", hits: recentPages() }));
  const [at, setAt] = useState(found.hits[0]?.id ?? "");
  const latest = useRef("");
  const chosen = useRef(false);

  useEffect(() => {
    const wanted = query.trim();
    latest.current = wanted;
    const done = (hits: readonly Hit[], error?: string) => {
      if (latest.current !== wanted) return; // A newer search is on its way.
      setFound({ query: wanted, hits, ...(error && { error }) });
      setAt(hits[0]?.id ?? "");
    };
    if (wanted === "") return done(recentPages());
    search(wanted).then(
      (hits) => done(hits),
      (error) => done([], messageOf(error)),
    );
  }, [query]);

  const rows = found.hits.flatMap((hit) => {
    const page = pages.find((each) => each.id === hit.id);
    return page ? [{ hit, page }] : [];
  });
  return (
    <Dialog open onOpenChange={(open) => !open && set({ dialog: null })}>
      <DialogContent
        onCloseAutoFocus={(event) => chosen.current && event.preventDefault()} // The page that opens takes the focus.
      >
        <DialogTitle className="sr-only">Search pages</DialogTitle>
        <Command label="Search pages" value={at} onValueChange={setAt}>
          <CommandInput autoFocus placeholder="Search pages" value={query} onValueChange={setQuery} />
          <CommandList label="Pages">
            <CommandEmpty>
              {found.error ?? (found.query ? `No pages match “${found.query}”. Try fewer letters or another word.` : "No other pages yet")}
            </CommandEmpty>
            {rows.length > 0 && (
              <CommandGroup heading={found.query ? undefined : "Recent"}>
                {rows.map(({ hit, page }) => {
                  const path = ancestorsOf(pages, page).reverse().map(titleOf).join(" / ");
                  return (
                    <CommandItem
                      key={page.id}
                      value={page.id}
                      onSelect={() => {
                        chosen.current = true;
                        set({ dialog: null });
                        void openPage(page.id, "body");
                      }}
                    >
                      <Icon name={page.icon} />
                      <div>
                        <div className="t">
                          <b className="cut">{hit.title ? <Marked parts={hit.title} /> : titleOf(page)}</b>
                          {path && <span className="p cut">{path}</span>}
                        </div>
                        {hit.text && (
                          <div className="s cut">
                            <Marked parts={hit.text} />
                          </div>
                        )}
                      </div>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
