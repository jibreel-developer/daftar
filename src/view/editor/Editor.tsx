import { type Editor as TiptapEditor, Extension } from "@tiptap/core";
import { Placeholder } from "@tiptap/extensions";
import { NodeSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { EditorContent, useEditor } from "@tiptap/react";
import { useEffect, useRef } from "react";
import { bodyEdited, followLink, setEditor } from "../store.ts";
import { title } from "../Title.tsx";
import { blockAt, dropItem, shiftBlock } from "./blocks.ts";
import { Handle } from "./Handle.tsx";
import { linkAddress } from "./schema.ts";
import { Slash, SlashMenu, slashMenuShown } from "./SlashMenu.tsx";
import { Toolbar } from "./Toolbar.tsx";
import { extensions } from "./views.ts";

let composing = false;
document.addEventListener("compositionstart", () => (composing = true), true);
document.addEventListener("compositionend", () => (composing = false), true);

/**
 * Stops editing without losing an unfinished IME composition. Blurring makes WebKit commit it.
 * ProseMirror ignores composition events once read-only, so it must see the end first.
 */
let focused: HTMLElement | null = null;
const lock = async (editor: TiptapEditor) => {
  focused = document.activeElement as HTMLElement | null;
  focused?.blur();
  for (let waited = 0; waited < 500 && (waited === 0 || composing || editor.view.composing); waited += 50)
    await new Promise((resolve) => setTimeout(resolve, 50));
  editor.setEditable(false, false);
};

const shift = (by: -1 | 1) => ({ editor }: { editor: TiptapEditor }) => {
  const block = blockAt(editor.state.doc, editor.state.selection.from);
  const tr = block && shiftBlock(editor.state, block, by);
  if (tr) editor.view.dispatch(tr);
  return true;
};

const Keys = Extension.create({
  name: "daftarKeys",
  priority: 1000,
  addKeyboardShortcuts: () => ({
    "Mod-Shift-ArrowUp": shift(-1),
    "Mod-Shift-ArrowDown": shift(1),
    // Follows the link at the cursor, or ticks the checklist item.
    "Mod-Enter": ({ editor }) => {
      if (editor.isActive("link")) {
        const { href } = editor.getAttributes("link");
        followLink(linkAddress(href) ?? href);
      }
      else if (editor.isActive("taskItem"))
        editor.commands.updateAttributes("taskItem", { checked: !editor.getAttributes("taskItem").checked });
      else return false;
      return true;
    },
    Enter: ({ editor }) => {
      const { selection } = editor.state;
      if (!(selection instanceof NodeSelection) || !["pageLink", "databaseLink"].includes(selection.node.type.name)) return false;
      (editor.view.nodeDOM(selection.from) as HTMLElement).querySelector("button")?.click();
      return true;
    },
    Tab: ({ editor }) => {
      const first = document.querySelector<HTMLElement>("#fmt button");
      if (editor.state.selection.empty || !first) return false;
      first.focus();
      return true;
    },
    ArrowUp: ({ editor }) => {
      if (slashMenuShown()) return false;
      const { $from, empty } = editor.state.selection;
      if (!empty || $from.index(0) > 0 || !editor.view.endOfTextblock("up") || blockAt(editor.state.doc, 0)!.pos !== 0) return false;
      if (editor.view.coordsAtPos($from.pos).top - editor.view.coordsAtPos(1).top > 8) return false;
      title.focus();
      return true;
    },
  }),
});

// All of this is constant, because a new object makes Tiptap update ProseMirror on every render,
// even in the middle of a composition.
const allExtensions = [
  ...extensions,
  Keys,
  Slash,
  Placeholder.configure({
    includeChildren: true,
    placeholder: ({ node, editor, pos }) => {
      if (node.type.name === "heading") return "Heading";
      if (node.type.name === "callout") return "Callout";
      if (node.type.name === "codeBlock") return "Code";
      const parent = editor.state.doc.resolve(pos).parent.type.name;
      return parent === "doc" ? "Type / for blocks" : parent === "blockquote" ? "Quote" : "List item";
    },
  }),
];
const editorProps = {
  attributes: { role: "textbox", "aria-multiline": "true", "aria-label": "Page text", spellcheck: "false" },
  handleDrop: (view: EditorView, event: DragEvent, _slice: unknown, move: boolean) => {
    const dragged = (view.dragging as { node?: NodeSelection } | null)?.node;
    const at = dragged && view.posAtCoords({ left: event.clientX, top: event.clientY });
    const tr = at && dropItem(view.state, { pos: dragged.from, node: dragged.node }, at.pos, move);
    if (!tr) return false;
    view.focus();
    view.dispatch(tr.setMeta("uiEvent", "drop"));
    return true;
  },
  handleDOMEvents: {
    click: (view: { state: { selection: { empty: boolean } } }, event: MouseEvent) => {
      const link = (event.target as Element).closest?.("a[href]");
      if (!link) return false;
      event.preventDefault();
      if (view.state.selection.empty) followLink(link.getAttribute("href")!);
      return false;
    },
    // WebKit's own undo list spans every page of this window. ProseMirror's belongs to this one.
    beforeinput: (_: unknown, event: InputEvent) => {
      if (event.inputType !== "historyUndo" && event.inputType !== "historyRedo") return false;
      event.preventDefault();
      return true;
    },
  },
};

export function Editor({ doc }: { doc: object }) {
  const area = useRef<HTMLDivElement>(null);
  // Tiptap owns the text after this. React never writes it back, which keeps IME input intact.
  const editor = useEditor({ extensions: allExtensions, content: doc, editorProps });

  useEffect(() => {
    editor.on("update", bodyEdited);
    setEditor({
      read: () => editor.getJSON(),
      lock: () => lock(editor),
      unlock: () => {
        if (editor.isDestroyed) return;
        editor.setEditable(true, false);
        if (focused?.isConnected) focused.focus({ preventScroll: true });
      },
      focus: (where) => (where === "title" ? title.focus() : void editor.commands.focus("start", { scrollIntoView: false })),
      undo: () => (title.hasFocus() ? title.undo() : void editor.chain().focus().undo().run()),
      redo: () => (title.hasFocus() ? title.redo() : void editor.chain().focus().redo().run()),
    });
    return () => {
      editor.off("update", bodyEdited);
      setEditor(null);
    };
  }, [editor]);

  /** The empty space under the text continues the page. */
  const writeBelow = () => {
    const last = editor.state.doc.lastChild;
    if (last?.type.name !== "paragraph" || last.content.size > 0)
      editor.commands.insertContentAt(editor.state.doc.content.size, { type: "paragraph" }, { updateSelection: false });
    editor.commands.focus("end");
  };
  return (
    <>
      <div className="blocks" ref={area}>
        <Handle editor={editor} area={area} />
        <EditorContent editor={editor} />
      </div>
      <div className="tail" onMouseDown={(event) => event.preventDefault()} onClick={writeBelow} />
      <Toolbar editor={editor} />
      <SlashMenu />
    </>
  );
}
