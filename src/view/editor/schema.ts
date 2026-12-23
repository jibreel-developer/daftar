import { type Extensions, getSchema, mergeAttributes, Node } from "@tiptap/core";
import Heading from "@tiptap/extension-heading";
import Highlight from "@tiptap/extension-highlight";
import Link from "@tiptap/extension-link";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import StarterKit from "@tiptap/starter-kit";

/** A link to a page of this notebook is stored as `page:<id>`, so renaming the page cannot break it. */
export const PAGE_LINK = "page:";

/** A web or mail address from what someone typed, or null. "example.com" becomes https. */
export const webAddress = (typed: string): string | null => {
  const text = typed.trim();
  const full = /^(https?:\/\/|mailto:)\S+$/i.test(text)
    ? text
    : /^[\w-]+(\.[\w-]+)+([/?#:]\S*)?$/.test(text)
      ? `https://${text}`
      : null;
  return full && URL.canParse(full) ? full : null;
};

/** A stored or pasted link address in the form that can be opened, or null. */
export const linkAddress = (href: unknown): string | null =>
  typeof href !== "string" ? null : href.startsWith(PAGE_LINK) ? href : webAddress(href);

export const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "inline*",
  defining: true,
  parseHTML: () => [{ tag: "div[data-callout]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { "data-callout": "" }), 0],
});

/** A link to a page on its own line. It shows the page's current title. */
export const PageLink = Node.create({
  name: "pageLink",
  group: "block",
  atom: true,
  addAttributes: () => ({
    page: { default: null, parseHTML: (element) => element.getAttribute("data-page"), renderHTML: ({ page }) => ({ "data-page": page }) },
  }),
  parseHTML: () => [{ tag: "div[data-page]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", HTMLAttributes],
});

/** A card that opens a database on one of its tabs. It stores only the database's id and the tab. */
export const DatabaseLink = Node.create({
  name: "databaseLink",
  group: "block",
  atom: true,
  addAttributes: () => ({
    database: { default: null, parseHTML: (element) => element.getAttribute("data-database"), renderHTML: ({ database }) => ({ "data-database": database }) },
    tab: { default: "table", parseHTML: (element) => element.getAttribute("data-tab"), renderHTML: ({ tab }) => ({ "data-tab": tab }) },
  }),
  parseHTML: () => [{ tag: "div[data-database]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", HTMLAttributes],
});

const TextLink = Link.extend({ addAttributes: () => ({ href: { default: null, parseHTML: (element) => linkAddress(element.getAttribute("href")) } }) }).configure({
  openOnClick: false, // Following one must never navigate this window.
  defaultProtocol: "https",
  HTMLAttributes: { target: null, rel: null },
  isAllowedUri: (url) => linkAddress(url) !== null,
});

/** The smallest heading that can be made. A page saved with smaller ones still opens and keeps them. */
const SMALLEST = 3;
/** The page title is the only h1, so a level 1 heading is an h2, and so on. */
const PageHeading = Heading.extend({
  parseHTML: () =>
    [1, 2, 3, 4, 5, 6].map((level) => ({
      tag: `h${level}`,
      getAttrs: (element) => ({ level: Math.min(Number(element.getAttribute("data-level")) || level, SMALLEST) }),
    })),
  renderHTML: ({ node, HTMLAttributes }) => {
    const { level } = node.attrs as { level: number };
    return [`h${Math.min(level + 1, 6)}`, mergeAttributes(HTMLAttributes, { "data-level": level }), 0];
  },
}).configure({ levels: [1, 2, SMALLEST] });

/**
 * Everything a saved page can contain. Only ever add to it: a page with a block that is missing
 * here cannot be opened. `views` replaces a block with a version that also has behaviour.
 */
export const makeExtensions = (
  views: { callout?: typeof Callout; pageLink?: typeof PageLink; databaseLink?: typeof DatabaseLink; link?: typeof TextLink } = {},
): Extensions => [
  StarterKit.configure({
    link: false,
    heading: false,
    trailingNode: false, // It would change a page just by opening it.
    dropcursor: { color: "var(--accent)", width: 2 },
  }),
  PageHeading,
  Highlight,
  TaskList,
  TaskItem.configure({ nested: true }),
  views.link ?? TextLink,
  views.callout ?? Callout,
  views.pageLink ?? PageLink,
  views.databaseLink ?? DatabaseLink,
];
export { TextLink };

const schema = getSchema(makeExtensions());
export { schema };

/** Throws on a page this editor cannot show, so it is never opened blank and then overwritten. */
export const parseDoc = (doc: string): object => {
  const json = JSON.parse(doc);
  const node = schema.nodeFromJSON(json);
  node.check();
  node.descendants(({ marks }) => {
    if (marks.some((mark) => mark.type.name === "link" && typeof mark.attrs.href !== "string")) throw new Error("A link has no address.");
  });
  return json;
};
