import { type Editor, Extension } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import { exitSuggestion, Suggestion, type SuggestionProps } from "@tiptap/suggestion";
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import { cn } from "../cn.ts";
import { isIme } from "../ime.ts";
import { Icon, type IconName } from "../icons.tsx";
import { pickPage } from "../PagePicker.tsx";
import { type View, VIEWS } from "../database/Database.tsx";
import { databaseOf, getState, livePage, newDatabase, titleOf } from "../store.ts";
import { insertAfter, lineAt, matchesCommand, TEXT_BLOCKS, type TextBlock, turnInto } from "./blocks.ts";
import { PAGE_LINK } from "./schema.ts";
import { choosePageFor } from "./views.ts";

type Item = { id: string; group: string; label: string; icon: IconName; words: string; run: (editor: Editor) => unknown };

/** Puts a text block where the cursor is, or below when this one already has text. */
const addText = (type: TextBlock) => (editor: Editor) => {
  const { state } = editor;
  const block = lineAt(state.doc, state.selection.from);
  if (!block) return;
  if (state.selection.$from.parent.content.size === 0) {
    const turned = turnInto(state, block.pos, type);
    if (turned) editor.view.dispatch(turned);
    return;
  }
  editor.view.dispatch(insertAfter(state, block, state.schema.nodes.paragraph!.create()));
  if (type !== "text") addText(type)(editor);
};

/** Puts a block without text at the cursor, always with a line to go on writing below it. */
const addObject = (editor: Editor, name: "horizontalRule" | "pageLink" | "databaseLink", attrs?: object) => {
  const { state } = editor;
  const { $from } = state.selection;
  const node = state.schema.nodes[name]!.create(attrs);
  const { tr } = state;
  let at = $from.after();
  if ($from.parent.type.name === "paragraph" && $from.parent.content.size === 0 && $from.depth === 1) {
    at = $from.before();
    tr.replaceWith(at, $from.after(), node);
  } else tr.insert(at, node);
  const below = at + node.nodeSize;
  if (!tr.doc.resolve(below).nodeAfter?.isTextblock) tr.insert(below, state.schema.nodes.paragraph!.create());
  editor.view.dispatch(tr.scrollIntoView());
  editor.commands.setTextSelection(below + 1);
  return at;
};

const addLink = (editor: Editor) => {
  const { from } = editor.state.selection;
  const { left, top, bottom } = editor.view.coordsAtPos(from);
  pickPage({
    at: () => new DOMRect(left, top, 0, bottom - top),
    label: "Add a link",
    web: true,
    pick: (href) => {
      const page = href.startsWith(PAGE_LINK) ? livePage(href.slice(PAGE_LINK.length)) : null;
      const text = page ? titleOf(page) : href.replace(/^(https?:\/\/|mailto:)/, "");
      editor
        .chain()
        .insertContentAt(from, [{ type: "text", text, marks: [{ type: "link", attrs: { href } }] }, { type: "text", text: " " }])
        .run();
    },
    done: () => editor.commands.focus(),
  });
};

/** A new database inside the open page, and a card for it where "/" was typed. */
const addDatabase = (view: View) => async (editor: Editor) => {
  const id = await newDatabase(getState().open?.id ?? null, false);
  if (id && !editor.isDestroyed) addObject(editor, "databaseLink", { database: id, tab: view });
};

const ITEMS: Item[] = [
  ...Object.entries(TEXT_BLOCKS).map(
    ([id, block]): Item => ({ id, group: "Text", ...block, run: addText(id as TextBlock) }),
  ),
  { id: "divider", group: "Text", label: "Divider", icon: "divider", words: "line rule hr", run: (editor) => void addObject(editor, "horizontalRule") },
  ...VIEWS.map(([view, label, icon]): Item => ({ id: view, group: "Database", label, icon, words: "database", run: addDatabase(view) })),
  {
    id: "pagelink",
    group: "Links",
    label: "Page link",
    icon: "doc",
    words: "",
    run: (editor) => choosePageFor(editor, addObject(editor, "pageLink")),
  },
  { id: "weblink", group: "Links", label: "Web link", icon: "link", words: "url website", run: addLink },
];

/* Tiptap runs the plugin outside React; this passes what it says on to the menu. */
type Menu = { editor: Editor; items: Item[]; rect: () => DOMRect | null; choose: (item: Item) => void };
let draw: (menu: Menu | null) => void = () => {};
let shown = false;
const show = (menu: Menu | null) => {
  shown = menu !== null;
  draw(menu);
};
/** While it is, the arrow keys belong to it. */
export const slashMenuShown = () => shown;
let onKey: (event: KeyboardEvent) => boolean = () => false;

const key = new PluginKey("slash");
const read = (props: SuggestionProps<Item, Item>): Menu | null => {
  const rect = props.clientRect;
  return rect?.() && props.items.length > 0 ? { editor: props.editor, items: props.items, rect, choose: props.command } : null;
};

export const Slash = Extension.create({
  name: "slash",
  addProseMirrorPlugins() {
    return [
      Suggestion<Item, Item>({
        pluginKey: key,
        editor: this.editor,
        char: "/",
        allowSpaces: true, // "/numbered list"
        allow: ({ state, range }) => !state.doc.resolve(range.from).parent.type.spec.code,
        // A row holds no database, so its "/" menu has no Database group.
        items: ({ query }) => {
          const row = databaseOf(livePage(getState().open?.id ?? null)) !== null;
          return ITEMS.filter((item) => !(row && item.group === "Database") && matchesCommand(query, item));
        },
        command: ({ editor, range, props }) => {
          editor.commands.deleteRange(range);
          props.run(editor);
        },
        render: () => ({
          onStart: (props) => show(read(props)),
          onUpdate: (props) => show(read(props)),
          onExit: () => show(null),
          onKeyDown: ({ event }) => onKey(event),
        }),
      }),
    ];
  },
});

export function SlashMenu() {
  const [menu, setMenu] = useState<Menu | null>(null);
  const [at, setAt] = useState(0);
  const [scrolled, follow] = useReducer((count: number) => count + 1, 0);
  const box = useRef<HTMLDivElement>(null);
  const items = menu?.items ?? [];
  const signature = items.map((item) => item.id).join();

  useEffect(() => {
    draw = setMenu;
    return () => {
      draw = () => {};
      shown = false;
      onKey = () => false;
    };
  }, []);
  useEffect(() => setAt(0), [signature]);
  useEffect(() => {
    onKey = (event) => {
      if (!menu || isIme(event)) return false;
      if (event.key === "Escape") {
        exitSuggestion(menu.editor.view, key);
        return true;
      }
      const by = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (by) setAt((now) => (now + by + items.length) % items.length);
      else if ((event.key === "Enter" || event.key === "Tab") && items[at]) menu.choose(items[at]);
      else return false;
      return true;
    };
    // Focus stays in the text, so the text field says which row is current.
    const field = menu?.editor.view.dom;
    if (!field) return;
    field.setAttribute("aria-controls", "slash");
    field.setAttribute("aria-activedescendant", `slash-${at}`);
    return () => {
      field.removeAttribute("aria-controls");
      field.removeAttribute("aria-activedescendant");
    };
  });
  // Clicking elsewhere puts it away. Clicks inside never reach this: they are handled on press.
  useEffect(() => {
    if (!menu) return;
    const away = (event: Event) => {
      if (!box.current?.contains(event.target as Node)) exitSuggestion(menu.editor.view, key);
    };
    const moved = (event: Event) => event.target !== box.current && follow();
    document.addEventListener("pointerdown", away, true);
    addEventListener("scroll", moved, true);
    addEventListener("resize", follow);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      removeEventListener("scroll", moved, true);
      removeEventListener("resize", follow);
    };
  }, [menu]);
  useLayoutEffect(() => {
    const list = box.current;
    const rect = menu?.rect();
    if (!rect || !list) return;
    const room = innerHeight - rect.bottom;
    const above = room < 260 && rect.top > room;
    list.style.maxHeight = `${Math.min(360, (above ? rect.top : room) - 16)}px`;
    list.style.left = `${Math.max(8, Math.min(rect.left - 8, innerWidth - list.offsetWidth - 8))}px`;
    list.style.top = `${above ? rect.top - list.offsetHeight - 4 : rect.bottom + 4}px`;
  }, [menu, at, scrolled]);
  useLayoutEffect(() => {
    if (menu) box.current?.querySelector(".on")?.scrollIntoView({ block: "nearest" });
  }, [menu, at]);

  if (!menu) return null;
  return (
    <div ref={box} id="slash" role="listbox" aria-label="Blocks" tabIndex={0} className="pop" onMouseDown={(event) => event.preventDefault()}>
      {["Text", "Database", "Links"].map((group) => {
        const rows = items.map((item, index) => ({ item, index })).filter(({ item }) => item.group === group);
        return (
          rows.length > 0 && (
            <div key={group} role="group" aria-label={group}>
              <div className="gl" aria-hidden="true">
                {group}
              </div>
              {rows.map(({ item, index }) => (
                <div
                  key={item.id}
                  id={`slash-${index}`}
                  role="option"
                  aria-selected={index === at}
                  className={cn("mi", index === at && "on")}
                  onPointerMove={() => index !== at && setAt(index)}
                  onClick={() => menu.choose(item)}
                >
                  <Icon name={item.icon} />
                  {item.label}
                </div>
              ))}
            </div>
          )
        );
      })}
    </div>
  );
}
