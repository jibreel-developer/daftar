import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { type ReactNode, useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import { Icon } from "../icons.tsx";
import { shown as shownKeys } from "../keys.ts";
import { pickPage } from "../PagePicker.tsx";

const STYLES: Array<{ mark: string; label: string; keys: string; face: ReactNode }> = [
  { mark: "bold", label: "Bold", keys: "⌘B", face: <b>B</b> },
  { mark: "italic", label: "Italic", keys: "⌘I", face: <i>I</i> },
  { mark: "strike", label: "Strikethrough", keys: "⇧⌘S", face: <s>S</s> },
  { mark: "code", label: "Code", keys: "⌘E", face: <Icon name="code" /> },
  { mark: "highlight", label: "Highlight", keys: "⇧⌘H", face: <Icon name="hi" /> },
];

/** The selected text, and the edges of the blocks it starts and ends in, which the bar keeps clear of. */
const selectedBox = ({ view, state }: Editor) => {
  const { $from, $to, from, to } = state.selection;
  const start = view.coordsAtPos(from, 1);
  const end = view.coordsAtPos(to, -1);
  const block = (pos: number) => (view.nodeDOM(pos) as HTMLElement | null)?.getBoundingClientRect?.();
  const oneLine = Math.abs(start.top - end.top) < 4;
  return {
    top: block($from.before())?.top ?? start.top,
    bottom: block($to.before())?.bottom ?? end.bottom,
    line: start.top,
    lineEnd: end.bottom,
    middle: oneLine ? (start.left + end.right) / 2 : start.left,
  };
};

/** Text styles, shown above the selected text. Tab moves into it, Escape back to the text. */
export function Toolbar({ editor }: { editor: Editor }) {
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const [pressed, setPressed] = useState(false); // Not while the mouse is still selecting.
  const bar = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const down = (event: PointerEvent) => !bar.current?.contains(event.target as Node) && setPressed(true);
    const up = () => setPressed(false);
    editor.on("transaction", redraw).on("focus", redraw).on("blur", redraw);
    addEventListener("pointerdown", down, true);
    addEventListener("pointerup", up, true);
    addEventListener("pointercancel", up, true);
    addEventListener("dragend", up, true);
    addEventListener("scroll", redraw, true);
    addEventListener("resize", redraw);
    return () => {
      editor.off("transaction", redraw).off("focus", redraw).off("blur", redraw);
      removeEventListener("pointerdown", down, true);
      removeEventListener("pointerup", up, true);
      removeEventListener("pointercancel", up, true);
      removeEventListener("dragend", up, true);
      removeEventListener("scroll", redraw, true);
      removeEventListener("resize", redraw);
    };
  }, [editor]);

  const { selection, doc } = editor.state;
  const shown =
    !pressed &&
    editor.isEditable &&
    !editor.view.composing &&
    selection instanceof TextSelection &&
    !selection.$from.parent.type.spec.code &&
    doc.textBetween(selection.from, selection.to, " ").trim() !== "" &&
    (editor.isFocused || bar.current?.contains(document.activeElement) === true);

  useLayoutEffect(() => {
    const own = bar.current;
    if (!shown || !own) return;
    const { top, bottom, line, lineEnd, middle } = selectedBox(editor);
    own.style.left = `${Math.max(8, Math.min(middle - own.offsetWidth / 2, innerWidth - own.offsetWidth - 8))}px`;
    // Above the block, or below it when the page has no room above. A block taller than the window: above the line.
    const room = (document.getElementById("view")?.getBoundingClientRect().top ?? 0) + 4;
    const fits = (at: number) => at >= room && at + own.offsetHeight <= innerHeight - 4;
    const choice = [top - own.offsetHeight - 4, bottom + 4, line - own.offsetHeight - 6].find(fits);
    own.style.top = `${choice ?? lineEnd + 6}px`;
  });
  if (!shown) return null;

  const link = () => {
    if (editor.isActive("link")) return void editor.chain().focus().extendMarkRange("link").unsetLink().run();
    const { left, top, width, height } = bar.current!.getBoundingClientRect();
    pickPage({
      at: () => new DOMRect(left, top, width, height),
      label: "Add a link",
      web: true,
      pick: (href) => editor.commands.setLink({ href }),
      done: () => editor.commands.focus(),
    });
  };
  const move = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const buttons = [...event.currentTarget.querySelectorAll("button")];
    const by = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (by) buttons[(buttons.indexOf(document.activeElement as HTMLButtonElement) + by + buttons.length) % buttons.length]!.focus();
    else if (event.key === "Escape" || event.key === "Tab") editor.commands.focus();
    else return;
    event.preventDefault();
  };
  const face = (name: string, label: string, keys: string, on: boolean, run: () => void, content: ReactNode, first = false) => (
    <button
      key={name}
      type="button"
      className="ib"
      aria-label={label}
      aria-pressed={on}
      title={`${label} ${keys}`.trim()}
      tabIndex={first ? 0 : -1}
      onClick={run}
    >
      {content}
    </button>
  );
  return (
    <div id="fmt" ref={bar} role="toolbar" aria-label="Text style" onMouseDown={(event) => event.preventDefault()} onKeyDown={move}>
      {STYLES.map(({ mark, label, keys, face: content }, index) =>
        face(mark, label, shownKeys(keys), editor.isActive(mark), () => editor.commands.toggleMark(mark), content, index === 0),
      )}
      {face("link", editor.isActive("link") ? "Remove link" : "Link", "", editor.isActive("link"), link, <Icon name="link" />)}
    </div>
  );
}
