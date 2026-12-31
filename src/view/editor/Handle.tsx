import type { Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { type RefObject, useEffect, useRef, useState } from "react";
import { cn } from "../cn.ts";
import { IconButton } from "../ui/button.tsx";
import { isLost } from "../ui/focus.ts";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../ui/menu.tsx";
import { type Block, blockAt, insertAfter, kindAt, removeBlock, TEXT_BLOCKS, type TextBlock, turnInto } from "./blocks.ts";

/** How far the buttons sit below the top of a block, so they line up with its first line. */
const DROP: Record<string, number> = { heading: 26, callout: 12, codeBlock: 8, horizontalRule: 0 };

/** The + and the grip next to the block under the mouse, or next to the cursor when reached by keyboard. */
export function Handle({ editor, area }: { editor: Editor; area: RefObject<HTMLDivElement | null> }) {
  const [block, setBlock] = useState<Block | null>(null);
  const [top, setTop] = useState(0);
  const [menu, setMenu] = useState(false);
  const own = useRef<HTMLDivElement>(null);
  const busy = useRef(false);
  busy.current = menu;

  const place = (next: Block | null) => {
    const dom = next && editor.view.nodeDOM(next.pos);
    if (!next || !(dom instanceof HTMLElement)) return setBlock(null);
    setBlock(next);
    setTop(dom.getBoundingClientRect().top - area.current!.getBoundingClientRect().top + (DROP[next.node.type.name] ?? 4));
  };

  useEffect(() => {
    const host = area.current!;
    const over = (event: MouseEvent) => {
      if (busy.current || event.buttons || own.current?.contains(event.target as Node)) return;
      const { left } = host.getBoundingClientRect();
      const found = editor.view.posAtCoords({ left: left + 30, top: event.clientY });
      if (!found) return;
      const { doc } = editor.state;
      const object = found.inside >= 0 ? doc.nodeAt(found.inside) : null;
      place(object?.isAtom ? { pos: found.inside, node: object } : blockAt(doc, found.pos));
    };
    const away = () => !busy.current && setBlock(null);
    host.addEventListener("mousemove", over);
    host.addEventListener("mouseleave", away);
    editor.on("update", away); // The block may have moved or gone.
    return () => {
      host.removeEventListener("mousemove", over);
      host.removeEventListener("mouseleave", away);
      editor.off("update", away);
    };
  }, [editor]);

  const run = (make: (block: Block) => Parameters<typeof editor.view.dispatch>[0] | null) => {
    const { doc } = editor.state;
    if (!editor.isEditable || !block || doc.nodeAt(block.pos) !== block.node) return false; // Out of date.
    const tr = make(block);
    if (tr) editor.view.dispatch(tr);
    return tr !== null;
  };
  const add = () => {
    const { schema } = editor;
    if (run((at) => insertAfter(editor.state, at, schema.nodes.paragraph!.create())))
      editor.chain().focus().insertContent("/").run();
  };
  const drag = (event: React.DragEvent) => {
    const { view, state } = editor;
    const dom = block && view.nodeDOM(block.pos);
    if (!block || state.doc.nodeAt(block.pos) !== block.node || !(dom instanceof HTMLElement)) return event.preventDefault();
    const node = NodeSelection.create(state.doc, block.pos);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", ""); // WebKit does not start a drag without data.
    event.dataTransfer.setDragImage(dom, 0, 12);
    view.dragging = Object.assign({ slice: node.content(), move: true }, { node }); // ProseMirror does the drop.
  };

  const kind = block && kindAt(editor.state.doc, block);
  return (
    <div
      ref={own}
      className={cn("gut", (block || menu) && "on")}
      style={{ top }}
      onFocus={(event) => {
        if (!block && event.target.matches(":focus-visible")) place(blockAt(editor.state.doc, editor.state.selection.from));
      }}
      onBlur={() => !busy.current && setBlock(null)}
    >
      <IconButton icon="plus" label="Add a block below" onMouseDown={(event) => event.preventDefault()} onClick={add} />
      <DropdownMenu open={menu} onOpenChange={setMenu}>
        <DropdownMenuTrigger
          render={<IconButton icon="grip" label="Block menu" title="Drag to move, click for menu" />}
          draggable
          onMouseDown={(event) => event.preventBaseUIHandler()} // Opens on click instead, so it can be dragged.
          onClick={() => setMenu(true)}
          onDragStart={drag}
          onDragEnd={() => {
            editor.view.dragging = null;
            setBlock(null);
          }}
        />
        <DropdownMenuContent
          aria-label="Block menu"
          finalFocus={() => {
            setTimeout(() => {
              // The text gets the focus, unless something else took it, such as the search.
              if (isLost() || document.activeElement?.closest(".gut")) editor.commands.focus(undefined, { scrollIntoView: false });
              setBlock(null);
            });
            return false;
          }}
        >
          <DropdownMenuGroup>
            {kind && (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger icon="turn">Turn into</DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  <DropdownMenuRadioGroup
                    value={kind}
                    onValueChange={(type) => run(({ pos }) => turnInto(editor.state, pos, type as TextBlock))}
                  >
                    {Object.entries(TEXT_BLOCKS).map(([type, { label, icon }]) => (
                      <DropdownMenuRadioItem key={type} value={type} icon={icon}>
                        {label}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            )}
            <DropdownMenuItem
              icon="dup"
              onClick={() => run(({ pos, node }) => editor.state.tr.insert(pos + node.nodeSize, node))}
            >
              Duplicate
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem icon="trash" danger onClick={() => run((at) => removeBlock(editor.state, at))}>
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
