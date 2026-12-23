import type { Page } from "../../api.ts";
import { checkOf, fromNames } from "../../formula.ts";
import { columnsOf, type Side } from "../../links.ts";
import { isAlive, pageById } from "../../pages.ts";

/** A column as a formula names it. */
export const inBrackets = (column: Pick<Side, "name">) => `[${(column.name || "Untitled").replaceAll("]", "]]")}]`;

export type Offers = {
  /** The database's own columns that a formula can use as they are. */
  columns: readonly Side[];
  /** What each link gives, as the text to put in. */
  links: readonly { id: string; name: string; texts: readonly string[] }[];
};

/**
 * What the formula editor offers in a database. By the kind of each column, because trying every text as a
 * formula would build the whole notebook's results again for each. A hidden other side is not offered, but works when typed.
 */
export const offersOf = (pages: readonly Page[], database: string): Offers => {
  /** Not a name that two columns share, a hidden one included: the editor would refuse it. The own columns stay, and the refusal says what to rename. */
  const isClear = (text: string) => "stored" in fromNames(pages, database, text);
  const all = columnsOf(pages, database);
  const columns = all.filter((each) => each.type !== "multi" && each.type !== "relation");
  const links = all.flatMap((link) => {
    if (link.type !== "relation" || link.hidden || !isClear(inBrackets(link))) return [];
    const target = pageById(pages, link.target ?? null);
    const theirs = target && isAlive(pages, target) ? columnsOf(pages, target.id) : [];
    if (theirs.length === 0) return []; // Deleted, in the trash, or it cannot be read.
    const pulls: string[] = [];
    const sums: string[] = [];
    for (const column of theirs) {
      if (column.type === "multi" || column.type === "relation") continue;
      const check = column.type === "formula" ? checkOf(pages, target!.id, column.id) : { kind: column.type };
      const text = `${inBrackets(link)}.${inBrackets(column)}`;
      if ("error" in check || !isClear(text)) continue;
      pulls.push(text);
      if (check.kind === "number") sums.push(`sum(${text})`);
    }
    const count = `count(${inBrackets(link)})`;
    // The other side mostly has many rows, where a single value is an error, so its totals come first.
    return [{ id: link.id, name: link.name || "Untitled", texts: link.from === undefined ? [...pulls, ...sums, count] : [count, ...sums, ...pulls] }];
  });
  return { columns, links };
};
