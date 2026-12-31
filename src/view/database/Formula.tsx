import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { Column, DatabaseSchema, Page } from "../../api.ts";
import { checkOf, fromNames, resultOf, toNames } from "../../formula.ts";
import { schemaOf, writeSchema } from "../../pages.ts";
import { cn } from "../cn.ts";
import { isIme } from "../ime.ts";
import { hasMod, shown } from "../keys.ts";
import { onLeave, titleOf, toast, trySchema, useStore } from "../store.ts";
import { Button } from "../ui/button.tsx";
import { DropdownMenuItem } from "../ui/menu.tsx";
import { ifLost } from "../ui/focus.ts";
import { Popover, PopoverClose, PopoverContent, wentTo } from "../ui/popover.tsx";
import { TYPES } from "./Cells.tsx";
import { heldText, resultText, turnInto } from "./data.ts";
import { inBrackets, offersOf } from "./offers.ts";

type Format = "plain" | "rupees";
/** A column as a formula. Its choices do not come along. */
const asFormula = ({ id, name }: Column, formula: string, format: Format | null): Column => ({ id, name, type: "formula", formula, ...(format && { format }) });
/** The same pages, but with this formula in the schema: what the whole notebook would be after Save. */
const pagesWith = (pages: readonly Page[], database: string, id: string, formula: string, format: Format | null) =>
  pages.map((page) => {
    const schema = page.id === database ? schemaOf(page) : null;
    if (!schema || schema === "unreadable") return page;
    return { ...page, schema: writeSchema({ ...schema, columns: schema.columns.map((each) => (each.id === id ? asFormula(each, formula, format) : each)) }) };
  });
/** The format a formula suggests by itself. Null when its result is no number. */
const hintOf = (check: ReturnType<typeof checkOf>) => ("kind" in check && check.kind === "number" ? check.format : null);
/** A number's format follows what the formula suggests, until the user picks another one. */
const formatFor = (column: Column, { hint, was }: Hints) => (hint && column.type === "formula" && column.format && column.format !== was ? column.format : hint);
/** What the new formula suggests, and what the saved one did. */
type Hints = { hint: Format | null; was: Format | null };

type Look = {
  line: string;
  /** Something wrong with the whole formula, so it cannot be saved. */
  wrong?: boolean;
  save?: { formula: string } & Hints;
};
/** What the line under the field says about a text, and what Save would store. */
const lookAt = (pages: readonly Page[], database: string, column: Column, was: Format | null, first: Page | undefined, today: string, text: string): Look => {
  if (!text.trim()) return { line: "Write a formula. The buttons below put in columns and functions." };
  const names = fromNames(pages, database, text.trim());
  if ("error" in names) return { line: names.error, wrong: true };
  let next = pagesWith(pages, database, column.id, names.stored, null);
  const check = checkOf(next, database, column.id);
  if ("error" in check) return { line: check.error, wrong: true };
  const save = { formula: names.stored, hint: hintOf(check), was };
  if (!first) return { line: "No rows yet, so there is no result to show.", save };
  const format = formatFor(column, save);
  if (format !== save.hint) next = pagesWith(pages, database, column.id, names.stored, format); // The format also decides how a number is rounded.
  const result = resultOf(next, first, column, today);
  return { line: `${resultText(result) || "Empty"} in the first row, ${titleOf(first)}${result.note ? `. ${result.note}` : ""}`, save };
};

/** Works on the column as saved when the change gets its turn. */
const withFormula = (now: DatabaseSchema, id: string, save: NonNullable<Look["save"]>): DatabaseSchema => {
  const column = now.columns.find((each) => each.id === id);
  if (!column) throw new Error("This column was deleted.");
  const next = asFormula(column, save.formula, formatFor(column, save));
  return column.type === "formula" ? { ...now, columns: now.columns.map((each) => (each.id === id ? next : each)) } : turnInto(now, next);
};

const FUNCTIONS = [
  ["if", "if(test, a, b)"],
  ["and", "and(test, test)"],
  ["or", "or(test, test)"],
  ["not", "not(test)"],
  ["empty", "empty([Column])"],
  ["round", "round(number, places)"],
  ["today", "today()"],
  ["sum", "sum([Link].[Column])"],
  ["count", "count([Link])"],
] as const;

type Props = {
  database: string;
  column: Column;
  /** The row whose result is shown. */
  first: Page | undefined;
  /** The button of the column's header. It opens under it, and gives the focus back to it. */
  button: RefObject<HTMLElement | null>;
  close: () => void;
};

/** The formula of a column. Nothing is saved before Save, so Escape leaves the column as it was. */
export function FormulaEditor({ database, column, first, button, close }: Props) {
  const pages = useStore((state) => state.pages);
  const today = useStore((state) => state.today);
  const [before] = useState(() => (column.type === "formula" ? toNames(pages, database, column.formula ?? "") : ""));
  const [text, setText] = useState(before);
  const [saving, setSaving] = useState(false);
  /** Why the last save failed. */
  const [problem, setProblem] = useState<string | null>(null);
  const was = useMemo(
    () => (column.type === "formula" ? hintOf(checkOf(pagesWith(pages, database, column.id, column.formula ?? "", null), database, column.id)) : null),
    [pages, database, column],
  );
  const look = useMemo(() => lookAt(pages, database, column, was, first, today, text), [pages, database, column, was, first, today, text]);
  const field = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const line = problem ?? look.line;
  const wrong = problem !== null || look.wrong === true;

  // Said once the typing rests. The first line is not: it is read with the field.
  const [said, setSaid] = useState("");
  const opening = useRef(line);
  useEffect(() => {
    if (line === opening.current) return;
    opening.current = "";
    const timer = setTimeout(() => setSaid(line), 700);
    return () => clearTimeout(timer);
  }, [line]);

  // ⌘N and ⌘K close it when nothing changed, and do nothing otherwise.
  useEffect(() =>
    onLeave(() => {
      if (text !== before) return false;
      close();
      return true;
    }),
  );

  /** Types at the caret, over the selection. As a command, because only that can be undone with ⌘Z. */
  const insert = (what: string, back = 0) => {
    const here = field.current!;
    here.focus();
    document.execCommand("insertText", false, what);
    here.selectionStart = here.selectionEnd -= back;
  };
  const save = async () => {
    if (!look.save || saving) return;
    if (column.type === "formula" && look.save.formula === column.formula) return close();
    const next = look.save;
    setSaving(true);
    const failed = await trySchema(database, (now) => withFormula(now, column.id, next));
    if (failed === null) return close();
    if (!field.current) return toast(failed); // Closed in the meantime.
    setSaving(false);
    setProblem(failed);
    field.current.focus();
  };
  const offers = useMemo(() => offersOf(pages, database), [pages, database]);
  const usable = offers.columns.filter((each) => each.id !== column.id);

  return (
    // Modal: a click that misses it must not also open a page. Nor may it throw the text away.
    <Popover open modal onOpenChange={(_, details) => (wentTo(details) && text !== before ? details.cancel() : close())}>
      <PopoverContent
        aria-label={`Formula of ${column.name || "Untitled"}`}
        className="fx"
        anchor={button}
        cover
        initialFocus={() => {
          const here = field.current!;
          here.focus();
          here.setSelectionRange(before.length, before.length);
          // The Mac's own text replacements (a dash for two hyphens) would break a formula. React has no event for them.
          here.addEventListener("beforeinput", (event) => event.inputType === "insertReplacementText" && event.preventDefault());
          return false;
        }}
        // After a click elsewhere the focus is where the click put it.
        finalFocus={ifLost(() => button.current?.focus())}
        onDragStart={(event) => event.stopPropagation()} // Text dragged here is not the header being dragged.
        onKeyDown={(event) => {
          if (isIme(event.nativeEvent) || event.key !== "Enter" || !hasMod(event)) return;
          event.preventDefault();
          void save();
        }}
      >
        <label className="gl" htmlFor={id}>
          Formula
        </label>
        <textarea
          ref={field}
          id={id}
          rows={3}
          defaultValue={before}
          readOnly={saving}
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          aria-invalid={wrong}
          aria-describedby={`${id}-line`}
          onInput={(event) => {
            setText(event.currentTarget.value);
            setProblem(null);
          }}
        />
        <Line id={`${id}-line`} text={line} wrong={wrong} />
        <span className="sr-only" role="status">
          {said}
        </span>
        <div className="ins">
          {usable.length > 0 && <Inserts label="Columns" items={usable.map((each) => [each.id, each.name || "Untitled", undefined])} pick={(name) => insert(inBrackets({ name }))} />}
          {offers.links.map(({ id, name, texts }) => (
            <Inserts key={id} label={`From ${name}`} items={texts.map((text) => [text, text, undefined])} pick={insert} />
          ))}
          <Inserts label="Functions" items={FUNCTIONS.map(([name, use]) => [name, name, use])} pick={(name) => insert(`${name}()`, name === "today" ? 0 : 1)} />
        </div>
        <div className="end">
          <PopoverClose render={<Button variant="plain" />}>Cancel</PopoverClose>
          <Button variant="primary" title={`Save (${shown("⌘↩")})`} disabled={!look.save || saving} onClick={() => void save()}>
            Save
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** The result or what is wrong. A long one scrolls, and WebKit gives a box that scrolls no place in the Tab order by itself. */
function Line({ id, text, wrong }: { id: string; text: string; wrong: boolean }) {
  const box = useRef<HTMLParagraphElement>(null);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const here = box.current!;
    setLong(here.scrollHeight > here.clientHeight + 10); // Half a line: some letters reach a pixel or two past theirs.
    here.scrollTop = 0;
  }, [text]);
  return (
    <p ref={box} id={id} tabIndex={long ? 0 : undefined} className={cn("line", wrong && "wrong")}>
      {text}
    </p>
  );
}

function Inserts({ label, items, pick }: { label: string; items: [key: string, name: string, title: string | undefined][]; pick: (name: string) => void }) {
  return (
    <div role="group" aria-label={label}>
      <div className="gl" aria-hidden="true">
        {label}
      </div>
      {items.map(([key, name, title]) => (
        // The press keeps the caret where it is in the field.
        <Button key={key} title={title ?? name} onMouseDown={(event) => event.preventDefault()} onClick={() => pick(name)}>
          <span className="cut">{name}</span>
        </Button>
      ))}
    </div>
  );
}

/** Formula in the Type menu. The engine refuses it while any row, also one in the trash, holds a value. */
export function FormulaItem({ database, column, onSelect }: { database: string; column: Column; onSelect: () => void }) {
  const pages = useStore((state) => state.pages);
  const held = heldText(pages, database, column.id);
  const why = useId();
  const refused = held !== null;
  return (
    <>
      {/* Not `disabled`: that would dim the ring of the focus too, and the keys do reach it, for the reason under it. */}
      <DropdownMenuItem
        icon={TYPES.formula[1]}
        aria-disabled={refused || undefined}
        aria-describedby={refused ? why : undefined}
        closeOnClick={!refused}
        onClick={refused ? undefined : onSelect}
      >
        {TYPES.formula[0]}
      </DropdownMenuItem>
      {refused && (
        <p id={why} className="gl why">
          Formula needs an empty column. {held}
        </p>
      )}
    </>
  );
}
