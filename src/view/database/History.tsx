import { useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import type { Cell, Change, Column, Page } from "../../api.ts";
import { Icon } from "../icons.tsx";
import { getState, loadHistory, restoreChange, useStore } from "../store.ts";
import { Pill, TYPES } from "./Cells.tsx";
import { dayText, numberText, schemaOf } from "./data.ts";

const day = (time: number) => new Date(time).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const clock = (time: number) => new Date(time).toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit" });
export const lastEdited = (time: number) => {
  if (Date.now() - time < 60_000) return "just now";
  return day(time) === day(Date.now()) ? `today at ${clock(time)}` : day(time);
};
/** The same, but an older day has its time too: one day can have many changes. */
const changedAt = (time: number) => (day(time) === day(Date.now()) ? lastEdited(time) : `${day(time)} at ${clock(time)}`);
/** Draws again every minute, so that "just now" does not stay. */
export const useMinutes = () => {
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    const timer = setInterval(redraw, 60_000);
    return () => clearInterval(timer);
  }, []);
};

/** How many entries show at first, and how many more each time. */
const PART = 100;
/** A longer text is cut, with a button for the rest. */
const LONG = 200;
const cut = (text: string) => {
  const letters = [...text];
  // Between words where there are any: a Hindi letter must not lose its vowel sign.
  return letters.length <= LONG ? text : `${letters.slice(0, LONG).join("").replace(/\s+\S*$/, "")}…`;
};

/** A value in the words the row's own fields use, or null when it is missing. */
const wordsOf = ({ kind, column }: Change, value: Cell): string | null => {
  if (kind === "link") return value === null ? null : String(value) || "Untitled";
  if (column?.type === "checkbox" && (value !== null || kind === "value")) return value === true ? "Checked" : "Unchecked";
  if (value === null || value === "") return null;
  if (typeof value === "number") return numberText(value, column!);
  if (column?.type === "date") return dayText(String(value));
  const chosen = chosenIn(column, value);
  return chosen ? chosen.map((choice) => choice.label).join(", ") : String(value);
};
const chosenIn = (column: Column | null, value: Cell) => {
  if (value === null || (column?.type !== "select" && column?.type !== "multi")) return null;
  const ids = [value].flat();
  return (column.choices ?? []).filter((choice) => ids.includes(choice.id));
};

function Value({ change, value, all }: { change: Change; value: Cell; all: boolean }) {
  const words = wordsOf(change, value);
  if (words === null) return <span className="none">None</span>;
  const chosen = chosenIn(change.column, value);
  if (chosen) return <span className="pills">{chosen.map((choice) => <Pill key={choice.id} choice={choice} />)}</span>;
  return <span>{all ? words : cut(words)}</span>;
}

/** What Restore does, for a screen reader, where every button would otherwise have the same name. */
const restoreName = (change: Change, name: string) => {
  const words = (value: Cell) => cut(wordsOf(change, value) ?? "None");
  if (change.kind !== "link") return `Restore ${name} to ${words(change.was)}`;
  return change.was === null ? `Restore ${name} without ${words(change.now)}` : `Restore ${name} with ${words(change.was)}`;
};

function Entry({ change, title, busy, restore }: { change: Change; title: string; busy: boolean; restore: (button: HTMLElement) => void }) {
  const { kind, column, was, now } = change;
  const [all, setAll] = useState(false);
  const name = kind === "notes" ? "Notes edited" : kind === "title" ? title : column?.name || "Untitled";
  const isLong = [was, now].some((value) => !chosenIn(column, value) && [...(wordsOf(change, value) ?? "")].length > LONG);
  return (
    // Takes the focus after Restore and "Show older", never with the Tab key.
    <li tabIndex={-1}>
      <Icon name={kind === "notes" ? "doc" : TYPES[kind === "title" ? "title" : column!.type][1]} />
      <span className="name">{name}</span>
      <span className="when">
        {change.restored && "Restored "}
        <time dateTime={new Date(change.time).toISOString()}>{changedAt(change.time)}</time>
      </span>
      {kind !== "notes" && (
        <div className="values">
          <Value change={change} value={was} all={all} />
          <span className="to">
            <span aria-hidden="true">→</span>
            <span className="sr-only"> changed to </span>
            <Value change={change} value={now} all={all} />
          </span>
          {isLong && (
            <button type="button" className="lk" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? "Show less" : "Show all"}
            </button>
          )}
          {kind === "lost" && <p>Column type changed</p>}
        </div>
      )}
      {change.restorable && (
        <button
          type="button"
          className="lk"
          aria-label={restoreName(change, name)}
          aria-disabled={busy || undefined} // Not `disabled`, which would take the focus away.
          onKeyDown={(event) => event.repeat && event.preventDefault()}
          // The list moves down after the first click of a double click, so the second one would land on another entry.
          onClick={(event) => !busy && event.detail < 2 && restore(event.currentTarget)}
        >
          Restore
        </button>
      )}
    </li>
  );
}

/** What changed in the open row, newest first. */
export function History({ row, database }: { row: Page; database: Page }) {
  const pages = useStore((state) => state.pages);
  const history = useStore((state) => (state.history?.id === row.id ? state.history : null));
  const busy = useStore((state) => state.restoring || state.locked !== false);
  const [count, setCount] = useState(PART);
  const list = useRef<HTMLOListElement>(null);
  const pressed = useRef<HTMLElement | null>(null);
  const changes = history?.changes;
  useMinutes();
  // Any change of the page list may be one of this row, or of a row it links to.
  useEffect(() => void loadHistory(), [pages]);
  const focusEntry = (at: number) => list.current?.querySelectorAll("li")[at]?.focus();
  // The button that was pressed is gone: Restore of a restored entry, or Retry. The focus goes to the newest entry.
  useLayoutEffect(() => {
    if (!pressed.current || pressed.current.isConnected) return;
    pressed.current = null;
    if (changes?.length) focusEntry(0);
    else document.getElementById("tab-history")?.focus();
  }, [history]);
  useLayoutEffect(() => {
    if (count > PART) focusEntry(count - PART);
  }, [count]);

  if (!history) return null; // Not read yet, which takes a moment only.
  const retry = async (button: HTMLElement) => {
    pressed.current = button;
    await loadHistory();
    if (getState().history?.problem) pressed.current = null;
  };
  const problem = history.problem !== null && (
    <div className="sheet nil">
      <p role="alert" className="mb-2">
        {changes?.length ? "This list may be out of date." : "Daftar cannot show this row’s history."} {history.problem}
      </p>
      <button type="button" className="lk" onClick={(event) => void retry(event.currentTarget)}>
        Retry
      </button>
    </div>
  );
  if (!changes?.length) return problem || <p className="sheet nil">No changes yet.</p>;

  const schema = schemaOf(database);
  const title = (schema && schema !== "unreadable" && schema.columns.find((column) => column.type === "title")?.name) || TYPES.title[0];
  const restore = async (change: Change, button: HTMLElement) => {
    pressed.current = button;
    if (!(await restoreChange(change))) pressed.current = null;
  };
  return (
    <>
      {problem}
      <div className="sheet changes">
        <ol ref={list}>
          {changes.slice(0, count).map((change) => (
            <Entry key={change.id} change={change} title={title} busy={busy} restore={(button) => void restore(change, button)} />
          ))}
        </ol>
        {changes.length > count && (
          <button type="button" className="lk" onClick={() => setCount(count + PART)}>
            Show older
          </button>
        )}
      </div>
    </>
  );
}
