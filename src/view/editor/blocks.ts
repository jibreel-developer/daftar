import { Fragment, type Node, type Schema, Slice } from "@tiptap/pm/model";
import { type EditorState, NodeSelection, TextSelection, type Transaction } from "@tiptap/pm/state";
import { dropPoint } from "@tiptap/pm/transform";
import type { IconName } from "../icons.tsx";

/** Blocks made of text. Any of them can be turned into any other. */
export const TEXT_BLOCKS = {
  text: { label: "Text", icon: "text", words: "paragraph plain" },
  heading1: { label: "Heading 1", icon: "head", words: "h1 title" },
  heading2: { label: "Heading 2", icon: "head", words: "h2 subtitle" },
  heading3: { label: "Heading 3", icon: "head", words: "h3" },
  bullet: { label: "Bulleted list", icon: "bullet", words: "ul points" },
  numbered: { label: "Numbered list", icon: "num", words: "ol ordered" },
  check: { label: "Checklist", icon: "check", words: "todo task" },
  quote: { label: "Quote", icon: "quote", words: "" },
  callout: { label: "Callout", icon: "info", words: "note" },
  code: { label: "Code", icon: "code", words: "" },
} as const satisfies Record<string, { label: string; icon: IconName; words: string }>;
export type TextBlock = keyof typeof TEXT_BLOCKS;

const LISTS: Partial<Record<string, { list: string; item: string }>> = {
  bullet: { list: "bulletList", item: "listItem" },
  numbered: { list: "orderedList", item: "listItem" },
  check: { list: "taskList", item: "taskItem" },
};
const isList = (node: Node) => Object.values(LISTS).some((each) => each!.list === node.type.name);
const isItem = (node: Node) => node.type.name === "listItem" || node.type.name === "taskItem";

/** A block the handle can grab: a top-level block or a list item, by its position in the document. */
export type Block = { pos: number; node: Node };

/**
 * The innermost block holding `pos`. The only item of a list stands for the whole list, because
 * taking it away must not leave an empty list behind.
 */
export const blockAt = (doc: Node, pos: number): Block | null => {
  const $pos = doc.resolve(Math.min(pos, doc.content.size));
  let depth = $pos.depth;
  while (depth > 1 && !isItem($pos.node(depth))) depth--;
  while (depth > 1 && $pos.node(depth - 1).childCount === 1 && (isItem($pos.node(depth)) || isList($pos.node(depth)))) {
    if (isItem($pos.node(depth - 1))) break;
    depth--;
  }
  if (depth > 0) return { pos: $pos.before(depth), node: $pos.node(depth) };
  // Between blocks, or on one without text inside.
  if ($pos.nodeAfter) return { pos: $pos.pos, node: $pos.nodeAfter };
  return $pos.nodeBefore && { pos: $pos.pos - $pos.nodeBefore.nodeSize, node: $pos.nodeBefore };
};

/**
 * The block a command typed at `pos` is about. Like blockAt, but a later line of a quote or list item
 * stands for itself, so the command leaves the lines around it and what holds them alone.
 */
export const lineAt = (doc: Node, pos: number): Block | null => {
  const $pos = doc.resolve(pos);
  if ($pos.depth < 2 || !$pos.parent.isTextblock) return blockAt(doc, pos);
  const holder = $pos.node(-1);
  const around = { pos: $pos.before(-1), node: holder };
  if (!isItem(holder)) return holder.childCount === 1 ? around : { pos: $pos.before(), node: $pos.parent };
  if ($pos.index(-1) > 0) return { pos: $pos.before(), node: $pos.parent };
  const block = blockAt(doc, pos)!;
  return isItem(block.node) || isList(block.node) ? block : around; // Not a quote around the whole list.
};

/** True when what was typed after "/" could mean this command. A space right after it means it is plain text. */
export const matchesCommand = (query: string, { label, words }: { label: string; words: string }) => {
  if (/^\s/.test(query)) return false;
  const wanted = query.trim().toLowerCase();
  const name = label.toLowerCase();
  return name.startsWith(wanted) || `${name} ${words}`.split(" ").some((word) => word.startsWith(wanted));
};

/** The list item `block` stands for, when it is a list with one item. */
const itemIn = (node: Node): Node => (isList(node) && node.childCount === 1 ? node.firstChild! : node);

export const textBlockOf = (block: Node): TextBlock | null => {
  if (block.type.name === "heading") return block.attrs.level === 1 ? "heading1" : block.attrs.level === 2 ? "heading2" : "heading3";
  const simple: Record<string, TextBlock> = {
    paragraph: "text",
    blockquote: "quote",
    callout: "callout",
    codeBlock: "code",
    taskItem: "check",
    taskList: "check",
    bulletList: "bullet",
    orderedList: "numbered",
  };
  return simple[block.type.name] ?? null;
};
/** Like textBlockOf, but a list item also knows which kind of list it is in. */
export const kindAt = (doc: Node, { pos, node }: Block): TextBlock | null =>
  textBlockOf(node.type.name === "listItem" ? doc.resolve(pos).parent : node);

/** Line breaks are nodes in normal text and plain characters in code. */
const inlineFor = (schema: Schema, from: Node, code: boolean): Fragment => {
  if (code) {
    const text = from.textBetween(0, from.content.size, undefined, (leaf) => (leaf.type.name === "hardBreak" ? "\n" : ""));
    return text ? Fragment.from(schema.text(text)) : Fragment.empty;
  }
  if (!from.type.spec.code) return from.content;
  const lines = from.textContent.split("\n").flatMap((line, i) => [
    ...(i ? [schema.nodes.hardBreak!.create()] : []),
    ...(line ? [schema.text(line)] : []),
  ]);
  return Fragment.from(lines);
};

const build = (schema: Schema, type: TextBlock, source: Node, rest: readonly Node[], checked: boolean): Node[] => {
  const { nodes } = schema;
  const inline = inlineFor(schema, source, type === "code");
  const paragraph = () => nodes.paragraph!.create(null, inline);
  const list = LISTS[type];
  if (list) {
    const attrs = type === "check" ? { checked } : null;
    return [nodes[list.list]!.create(null, nodes[list.item]!.create(attrs, [paragraph(), ...rest]))];
  }
  if (type === "text") return [paragraph(), ...rest];
  if (type === "quote") return [nodes.blockquote!.create(null, paragraph()), ...rest];
  if (type === "callout") return [nodes.callout!.create(null, inline), ...rest];
  if (type === "code") return [nodes.codeBlock!.create(null, inline), ...rest];
  return [nodes.heading!.create({ level: Number(type.at(-1)) }, inline), ...rest];
};

/** Turns the block at `pos` into another kind, keeping its text, its nested blocks and its place. */
export const turnInto = (state: EditorState, pos: number, type: TextBlock): Transaction | null => {
  const { doc, schema, tr } = state;
  const block = doc.nodeAt(pos);
  if (!block) return null;
  const item = itemIn(block);
  const holder = isItem(item) || item.type.name === "blockquote";
  const source = holder ? item.firstChild! : item;
  const unwrap = item.type.name === "blockquote" && type === "text";
  if (!source.isTextblock && !unwrap) return null;
  const rest = holder ? item.children.slice(1) : [];
  const made = unwrap ? [...item.children] : build(schema, type, source, rest, item.attrs.checked === true);

  const $pos = doc.resolve(pos);
  let from = pos;
  let to = pos + block.nodeSize;
  let next = made;
  if (isItem(block)) {
    // Split its list around it.
    const list = $pos.parent;
    const index = $pos.index();
    from = $pos.before();
    to = $pos.after();
    next = [
      ...(index > 0 ? [list.copy(Fragment.from(list.children.slice(0, index)))] : []),
      ...made,
      ...(index + 1 < list.childCount ? [list.copy(Fragment.from(list.children.slice(index + 1)))] : []),
    ];
    pos = from + (index > 0 ? next[0]!.nodeSize : 0);
  }
  tr.replaceWith(from, to, next);
  let inside = pos + 1;
  for (let node = tr.doc.nodeAt(pos)!; !node.isTextblock; node = node.firstChild!) inside++;
  const end = inside + tr.doc.resolve(inside).parent.content.size;
  return tr.setSelection(TextSelection.create(tr.doc, end)).scrollIntoView();
};

/** Puts `node` right after the block, with the cursor in it. In a list, a list item stays an item. */
export const insertAfter = (state: EditorState, { pos, node: block }: Block, node: Node): Transaction => {
  const at = pos + block.nodeSize;
  const { tr, schema } = state;
  if (isItem(block)) {
    const first = node.type === schema.nodes.paragraph ? [node] : [schema.nodes.paragraph!.create(), node];
    const attrs = block.type.name === "taskItem" ? { checked: false } : null;
    tr.insert(at, block.type.create(attrs, first));
    return tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1 + (first.length > 1 ? 2 : 0)))).scrollIntoView();
  }
  tr.insert(at, node);
  const made = tr.doc.nodeAt(at)!;
  const selection = made.isAtom ? NodeSelection.create(tr.doc, at) : TextSelection.near(tr.doc.resolve(at + 1));
  return tr.setSelection(selection).scrollIntoView();
};

/** Deletes the block, leaving one empty line when it was the last thing on the page. */
export const removeBlock = (state: EditorState, { pos, node }: Block): Transaction => {
  const { tr, schema } = state;
  if (state.doc.childCount === 1 && state.doc.firstChild === node) tr.replaceWith(0, state.doc.content.size, schema.nodes.paragraph!.create());
  else tr.delete(pos, pos + node.nodeSize);
  return tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(pos, tr.doc.content.size)), -1)).scrollIntoView();
};

/** Swaps the block with its neighbour above or below, keeping the cursor in it. */
export const shiftBlock = (state: EditorState, block: Block, by: -1 | 1): Transaction | null => {
  const $pos = state.doc.resolve(block.pos);
  const index = $pos.index();
  const other = $pos.parent.maybeChild(index + by);
  if (!other) return null;
  if (isItem($pos.parent) && index + by === 0) return null; // That is the text of the item holding this block.
  const { tr, selection } = state;
  const offset = selection.from - block.pos;
  const to = by < 0 ? block.pos - other.nodeSize : block.pos + other.nodeSize;
  tr.delete(block.pos, block.pos + block.node.nodeSize).insert(to, block.node);
  return tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(to + offset, tr.doc.content.size)))).scrollIntoView();
};

/**
 * Drops a dragged list item at `at`. Null when ProseMirror's own drop is right, which is inside a list.
 * Anywhere else it would put the item in a bulleted list, whatever list it came from.
 */
export const dropItem = (state: EditorState, { pos, node }: Block, at: number, move: boolean): Transaction | null => {
  if (!isItem(node)) return null;
  const { doc, tr } = state;
  const to = dropPoint(doc, at, new Slice(Fragment.from(node), 0, 0));
  if (to === null || isList(doc.resolve(to).parent) || (to > pos && to < pos + node.nodeSize)) return null;
  if (move) tr.delete(pos, pos + node.nodeSize);
  const target = tr.mapping.map(to);
  tr.insert(target, doc.resolve(pos).parent.type.create(null, node));
  return tr.setSelection(TextSelection.near(tr.doc.resolve(target + 1)));
};
