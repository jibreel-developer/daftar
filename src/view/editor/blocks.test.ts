import { expect, test } from "bun:test";
import type { Node } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { blockAt, dropItem, insertAfter, lineAt, matchesCommand, removeBlock, shiftBlock, TEXT_BLOCKS, type TextBlock, turnInto } from "./blocks.ts";
import { plainText } from "../../text.ts";
import { makeExtensions, parseDoc, schema, webAddress } from "./schema.ts";

const t = (text: string) => ({ type: "text", text });
const p = (text: string) => ({ type: "paragraph", content: text ? [t(text)] : [] });
const li = (text: string, ...rest: object[]) => ({ type: "listItem", content: [p(text), ...rest] });
const ul = (...items: object[]) => ({ type: "bulletList", content: items });
const page = (...content: object[]) => EditorState.create({ doc: schema.nodeFromJSON({ type: "doc", content }) });

/** The page in short form: text is bare, other blocks are `kind[...]`. */
const show = (node: Node): string =>
  node.isText
    ? node.text!
    : node.type.name === "hardBreak"
      ? "/"
      : node.type.name === "doc"
        ? node.children.map(show).join(" ")
        : node.type.name === "paragraph"
          ? node.children.map(show).join("") || "_"
          : `${node.type.name}${node.attrs.level ?? ""}${node.attrs.checked ? "+" : ""}[${node.children.map(show).join(node.isTextblock ? "" : " ")}]`;

const at = (state: EditorState, text: string) => {
  let found = -1;
  state.doc.descendants((node, pos) => void (node.isText && node.text === text && (found = pos)));
  return blockAt(state.doc, found)!;
};
const turn = (state: EditorState, text: string, type: TextBlock) => {
  const next = state.apply(turnInto(state, at(state, text).pos, type)!);
  next.doc.check();
  // The cursor must land in the text that was turned.
  expect(next.selection.$from.parent.textContent).toContain(text.slice(0, 1));
  return show(next.doc);
};

test("a block turns into every kind and back", () => {
  for (const type of Object.keys(TEXT_BLOCKS) as TextBlock[]) {
    const there = page(p("x"), p("a"), p("y"));
    const turned = there.apply(turnInto(there, at(there, "a").pos, type)!);
    turned.doc.check();
    expect(show(turned.apply(turnInto(turned, at(turned, "a").pos, "text")!).doc)).toBe("x a y");
  }
});

test("turning one list item splits its list and keeps what is nested in it", () => {
  const state = page(ul(li("a"), li("b", ul(li("n"))), li("c")));
  expect(turn(state, "b", "heading2")).toBe("bulletList[listItem[a]] heading2[b] bulletList[listItem[n]] bulletList[listItem[c]]");
  expect(turn(state, "b", "check")).toBe(
    "bulletList[listItem[a]] taskList[taskItem[b bulletList[listItem[n]]]] bulletList[listItem[c]]",
  );
  expect(turn(state, "a", "text")).toBe("a bulletList[listItem[b bulletList[listItem[n]]] listItem[c]]");
  expect(turn(state, "n", "quote")).toBe("bulletList[listItem[a] listItem[b blockquote[n]] listItem[c]]");
});

test("code keeps line breaks and drops styles, and comes back as lines", () => {
  const state = page({ type: "paragraph", content: [{ ...t("a"), marks: [{ type: "bold" }] }, { type: "hardBreak" }, t("b")] });
  const code = state.apply(turnInto(state, 0, "code")!);
  expect(show(code.doc)).toBe("codeBlock[a\nb]");
  expect(show(code.apply(turnInto(code, 0, "text")!).doc)).toBe("a/b");
});

test("deleting never leaves an empty list or an empty page", () => {
  const remove = (state: EditorState, text: string) => show(state.apply(removeBlock(state, at(state, text))).doc);
  expect(remove(page(p("x"), ul(li("a"))), "a")).toBe("x");
  expect(remove(page(ul(li("a"), li("b"))), "a")).toBe("bulletList[listItem[b]]");
  expect(remove(page(ul(li("a", ul(li("n"))))), "n")).toBe("bulletList[listItem[a]]");
  expect(remove(page({ type: "blockquote", content: [ul(li("a"))] }, p("x")), "a")).toBe("x");
  expect(remove(page(p("a")), "a")).toBe("_");
  expect(remove(page(ul(li("a"))), "a")).toBe("_");
});

test("a new block goes below, as an item inside a list", () => {
  const add = (state: EditorState, text: string, node: object) =>
    show(state.apply(insertAfter(state, at(state, text), schema.nodeFromJSON(node))).doc);
  expect(add(page(p("a"), p("b")), "a", p("new"))).toBe("a new b");
  expect(add(page(ul(li("a"), li("b"))), "a", p("new"))).toBe("bulletList[listItem[a] listItem[new] listItem[b]]");
  expect(add(page(p("a")), "a", { type: "pageLink" })).toBe("a pageLink[]");
});

test("a block moves past its neighbour and stays put at the edge", () => {
  const state = page(p("a"), p("bb"), p("c"));
  const withCursor = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 5)));
  const up = withCursor.apply(shiftBlock(withCursor, at(withCursor, "bb"), -1)!);
  expect(show(up.doc)).toBe("bb a c");
  expect(up.selection.from).toBe(2);
  expect(shiftBlock(up, at(up, "bb"), -1)).toBeNull();
  expect(show(up.apply(shiftBlock(up, at(up, "bb"), 1)!).doc)).toBe("a bb c");
});

test("a page the editor cannot show is an error, never blank", () => {
  for (const doc of ["", "{}", '{"type":"doc","content":[]}', '{"type":"doc","content":[{"type":"spreadsheet"}]}'])
    expect(() => parseDoc(doc)).toThrow();
  // What the proof app could store still opens.
  const marks = ["bold", "italic", "strike", "underline", "code"].map((type) => ({ ...t(type), marks: [{ type }] }));
  parseDoc(JSON.stringify({ type: "doc", content: [{ type: "heading", attrs: { level: 6 }, content: marks }, { type: "horizontalRule" }] }));
});

test("only web and mail addresses become links", () => {
  expect(webAddress(" example.com/a ")).toBe("https://example.com/a");
  expect(webAddress("mailto:a@b.c")).toBe("mailto:a@b.c");
  for (const bad of ["", "hello", "javascript:alert(1)", "file:///etc", "two words.com x"]) expect(webAddress(bad)).toBeNull();
});

/** What a slash command does on the empty line at `path`, once its own text is gone. */
const command = (state: EditorState, path: number[], type: TextBlock) => {
  let pos = 0;
  let node = state.doc;
  for (const index of path) {
    for (const before of node.children.slice(0, index)) pos += before.nodeSize;
    node = node.child(index);
    pos++;
  }
  const next = state.apply(turnInto(state, lineAt(state.doc, pos)!.pos, type)!);
  next.doc.check();
  return show(next.doc);
};

test("a slash command changes only the line it was typed on", () => {
  const quote = (...content: object[]) => ({ type: "blockquote", content });
  const second = page(quote(p("first"), p("")), p("x"));
  expect(command(second, [0, 1], "heading1")).toBe("blockquote[first heading1[]] x");
  expect(command(second, [0, 1], "bullet")).toBe("blockquote[first bulletList[listItem[_]]] x");
  expect(command(page(quote(p(""), p("second"))), [0, 0], "heading1")).toBe("blockquote[heading1[] second]");
  const item = page(ul({ type: "listItem", content: [p("a"), p("")] }, li("b")));
  expect(command(item, [0, 0, 1], "heading2")).toBe("bulletList[listItem[a heading2[]] listItem[b]]");
  expect(command(page(ul(li("a", quote(p(""))))), [0, 0, 1, 0], "callout")).toBe("bulletList[listItem[a callout[]]]");
  expect(command(page(quote(ul(li("")))), [0, 0, 0, 0], "text")).toBe("blockquote[_]");
  // The only line of a quote, and the first line of a list item, stand for the block itself, as before.
  expect(command(page(quote(p(""))), [0, 0], "heading1")).toBe("heading1[]");
  expect(command(page(ul(li("a"), li(""))), [0, 1, 0], "heading1")).toBe("bulletList[listItem[a]] heading1[]");
});

test("a list inside an item cannot trade places with that item's text", () => {
  const state = page(ul(li("a", ul(li("n")))));
  expect(shiftBlock(state, at(state, "n"), -1)).toBeNull();
  const lists = page(ul(li("a", ul(li("n")), ul(li("m")))));
  const two = lists.apply(lists.tr.setSelection(TextSelection.create(lists.doc, at(lists, "m").pos + 4)));
  expect(show(two.apply(shiftBlock(two, at(two, "m"), -1)!).doc)).toBe(
    "bulletList[listItem[a bulletList[listItem[m]] bulletList[listItem[n]]]]",
  );
});

test("any other block inside an item still moves past the item's later lines", () => {
  const quote = { type: "blockquote", content: [p("q")] };
  const state = page(ul(li("a", quote, p("z"))));
  let pos = -1;
  state.doc.descendants((node, at) => void (node.type.name === "blockquote" && (pos = at)));
  const q = { pos, node: state.doc.nodeAt(pos)! };
  expect(show(state.apply(shiftBlock(state, q, 1)!).doc)).toBe("bulletList[listItem[a z blockquote[q]]]");
  expect(shiftBlock(state, q, -1)).toBeNull(); // Never above the item's own text.
});

test("a list item dragged out keeps its kind of list", () => {
  const ol = (...items: object[]) => ({ type: "orderedList", content: items });
  const state = page(ol(li("a"), li("b"), li("c")), p("x"));
  const b = at(state, "b");
  const end = state.doc.content.size;
  expect(show(state.apply(dropItem(state, b, end, true)!).doc)).toBe(
    "orderedList[listItem[a] listItem[c]] x orderedList[listItem[b]]",
  );
  expect(show(state.apply(dropItem(state, b, end, false)!).doc)).toBe(
    "orderedList[listItem[a] listItem[b] listItem[c]] x orderedList[listItem[b]]",
  );
  expect(dropItem(state, b, at(state, "c").pos + 2, true)).toBeNull(); // Inside a list: the normal drop.
  const done = { type: "taskItem", attrs: { checked: true }, content: [p("t")] };
  const tasks = page({ type: "taskList", content: [done, done] }, p("x"));
  expect(show(tasks.apply(dropItem(tasks, blockAt(tasks.doc, 2)!, tasks.doc.content.size, true)!).doc)).toBe(
    "taskList[taskItem+[t]] x taskList[taskItem+[t]]",
  );
});

test("text after a slash and a space is not a command", () => {
  const check = { label: "Checklist", words: "todo task" };
  expect(matchesCommand(" check", check)).toBe(false);
  expect(matchesCommand(" ", check)).toBe(false);
  for (const query of ["", "check", "TODO"]) expect(matchesCommand(query, check)).toBe(true);
  for (const query of ["numbered", "numbered li", "numbered list", "list", "ordered"])
    expect(matchesCommand(query, TEXT_BLOCKS.numbered)).toBe(true);
  expect(matchesCommand("numbered x", TEXT_BLOCKS.numbered)).toBe(false);
});

test("a link without an address makes a page unreadable, not the app", () => {
  const link = (attrs: object) =>
    JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ ...t("a"), marks: [{ type: "link", attrs }] }] }] });
  for (const bad of [{}, { href: null }, { href: 5 }]) expect(() => parseDoc(link(bad))).toThrow("no address");
  for (const good of ["https://a.b", "page:x", "example.com"]) parseDoc(link({ href: good }));
});

/** The attributes the editor gives a pasted element, or false when it ignores it. */
const pasted = (tag: string, attributes: Record<string, string>) => {
  const element = { getAttribute: (name: string) => attributes[name] ?? null } as unknown as HTMLElement;
  const rules = [...Object.values(schema.nodes), ...Object.values(schema.marks)].flatMap((type) => type.spec.parseDOM ?? []);
  const rule = rules.find((each) => "tag" in each && each.tag === tag) as { getAttrs: (element: HTMLElement) => object | false };
  return rule.getAttrs(element);
};

test("headings stop at level 3, but a smaller one that was saved still opens", () => {
  expect([1, 2, 3, 4, 5, 6].map((level) => pasted(`h${level}`, {}))).toEqual([1, 2, 3, 3, 3, 3].map((level) => ({ level })));
  expect(pasted("h4", { "data-level": "3" })).toEqual({ level: 3 });
  const heading = makeExtensions().find((each) => each.name === "heading")!;
  expect(heading.options.levels).toEqual([1, 2, 3]); // What typing "####" and the shortcuts go by.
  const saved = { type: "doc", content: [{ type: "heading", attrs: { level: 5 }, content: [t("small")] }] };
  expect(parseDoc(JSON.stringify(saved))).toEqual(saved);
});

test("a pasted link gets an address that can be opened, or is plain text", () => {
  const href = (address: string) => pasted("a[href]", { href: address });
  expect(href("example.com/a")).toEqual({ href: "https://example.com/a" });
  expect(href("https://a.b/c")).toEqual({ href: "https://a.b/c" });
  expect(href("page:1234")).toEqual({ href: "page:1234" });
  for (const bad of ["/local", "javascript:alert(1)", "file:///etc"]) expect(href(bad)).toBe(false);
});

test("a database card keeps only the database and the tab, and adds no search text", () => {
  const card = { type: "databaseLink", attrs: { database: "d1", tab: "board" } };
  const doc = JSON.stringify({ type: "doc", content: [p("above"), card, p("below")] });
  const parsed = parseDoc(doc);
  expect(schema.nodeFromJSON(parsed).toJSON()).toEqual(JSON.parse(doc));
  expect(plainText(doc)).toBe("above\nbelow");
  // Saved without a tab, it opens on Table; one whose database is gone still opens.
  const bare = schema.nodeFromJSON({ type: "doc", content: [{ type: "databaseLink", attrs: { database: "gone" } }] });
  expect(bare.firstChild!.attrs).toEqual({ database: "gone", tab: "table" });
  const state = page(p("a"));
  const next = state.apply(insertAfter(state, at(state, "a"), schema.nodeFromJSON({ type: "databaseLink", attrs: { database: "d1", tab: "calendar" } })));
  expect(show(next.doc)).toBe("a databaseLink[]");
});
