import { useEffect, useRef } from "react";
import { getState, setOpenTitle, useStore } from "./store.ts";

let field: HTMLElement | null = null;
let focusBody: () => void = () => {};
// ponytail: undo in the title is one step, back to what it was when the cursor came in.
let before = "";
let undone: string | null = null;

const write = (text: string) => {
  field!.textContent = text;
  setOpenTitle(text);
  getSelection()?.selectAllChildren(field!);
  getSelection()?.collapseToEnd();
};

export const title = {
  hasFocus: () => field !== null && document.activeElement === field,
  focus: () => {
    field?.focus();
    if (!field) return;
    getSelection()?.selectAllChildren(field);
    getSelection()?.collapseToEnd();
  },
  selectAll: () => {
    field?.focus();
    if (field) getSelection()?.selectAllChildren(field);
  },
  undo: () => {
    const now = getState().open!.title;
    if (now === before) return;
    write(before);
    undone = now;
  },
  redo: () => {
    if (undone === null) return;
    write(undone);
    undone = null;
  },
};

/** The page title, typed right on the page. React does not write it while it has the focus. */
export function Title({ editable, onEnter }: { editable: boolean; onEnter: () => void }) {
  const text = useStore((state) => state.open?.title ?? "");
  const locked = useStore((state) => state.locked);
  const own = useRef<HTMLSpanElement>(null);
  focusBody = onEnter;

  useEffect(() => {
    const here = (field = own.current!);
    // WebKit's own undo list spans every page of this window. Not through React, which renames this event.
    const keepUndoHere = (event: InputEvent) => {
      if (event.inputType === "historyUndo" || event.inputType === "historyRedo") event.preventDefault();
    };
    here.addEventListener("beforeinput", keepUndoHere);
    return () => {
      here.removeEventListener("beforeinput", keepUndoHere);
      field = null;
    };
  }, []);
  useEffect(() => {
    const here = own.current!;
    if (document.activeElement !== here && here.textContent !== text) here.textContent = text;
  }, [text]);

  return (
    <h1>
      <span
        ref={own}
        role="textbox"
        aria-label="Page title"
        data-ph="Untitled"
        spellCheck={false}
        contentEditable={editable && !locked ? "plaintext-only" : false}
        suppressContentEditableWarning
        tabIndex={0}
        onFocus={() => {
          before = getState().open?.title ?? "";
          undone = null;
        }}
        onInput={(event) => {
          const here = event.currentTarget;
          const composing = (event.nativeEvent as InputEvent).isComposing;
          if (!composing && here.textContent === "") here.replaceChildren(); // A stray <br> would hide the placeholder.
          undone = null;
          setOpenTitle((here.textContent ?? "").replace(/\s*\n\s*/g, " "));
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") title[event.shiftKey ? "redo" : "undo"]();
          else if (event.key === "Enter" || (event.key === "ArrowDown" && atLastLine(event.currentTarget))) focusBody();
          else return;
          event.preventDefault();
        }}
      />
    </h1>
  );
}

const atLastLine = (here: HTMLElement) => {
  const caret = getSelection()?.rangeCount ? getSelection()!.getRangeAt(0).getClientRects()[0] : undefined;
  return !caret || here.getBoundingClientRect().bottom - caret.bottom < 14;
};
