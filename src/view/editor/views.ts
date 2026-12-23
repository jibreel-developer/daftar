import type { Editor } from "@tiptap/core";
import { iconSvg } from "../icons.tsx";
import { pickPage } from "../PagePicker.tsx";
import { openDatabase, VIEWS } from "../database/Database.tsx";
import { followLink, getState, isDatabase, linkProblem, livePage, set, subscribe, titleOf } from "../store.ts";
import { Callout, DatabaseLink, linkAddress, makeExtensions, PAGE_LINK, PageLink, TextLink } from "./schema.ts";

/** Opens the page picker for the page link block at `pos`. */
export const choosePageFor = (editor: Editor, pos: number) => {
  const place = editor.view.nodeDOM(pos);
  if (!(place instanceof HTMLElement)) return;
  pickPage({
    at: () => place.getBoundingClientRect(),
    label: "Choose a page",
    web: false,
    pick: (href) =>
      editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, "page", href.slice(PAGE_LINK.length))),
    done: () => editor.commands.focus(),
  });
};

const CalloutView = Callout.extend({
  addNodeView: () => () => {
    const dom = document.createElement("div");
    dom.className = "callout";
    dom.innerHTML = `<span contenteditable="false">${iconSvg("info")}</span>`;
    const contentDOM = dom.appendChild(document.createElement("p"));
    return { dom, contentDOM };
  },
});

const PageLinkView = PageLink.extend({
  addNodeView:
    () =>
    ({ node, editor, getPos }) => {
      const dom = document.createElement("div");
      const button = dom.appendChild(document.createElement("button"));
      button.type = "button";
      const label = document.createElement("span");
      label.className = "cut";
      let id = node.attrs.page as string | null;
      let drawn: string | undefined;

      const draw = () => {
        const page = livePage(id);
        const text = page ? titleOf(page) : id === null ? "Choose a page" : `${linkProblem(id)}. Choose another`;
        if (drawn === `${page?.icon}/${text}`) return;
        drawn = `${page?.icon}/${text}`;
        button.className = page ? "plink" : "slot";
        button.innerHTML = iconSvg(page?.icon ?? "link");
        label.textContent = text;
        button.append(label);
      };
      button.onclick = () => {
        if (id !== null && livePage(id)) followLink(PAGE_LINK + id);
        else if (editor.isEditable) choosePageFor(editor, getPos()!);
      };
      draw();
      const stop = subscribe(draw);
      return {
        dom,
        update: (next) => {
          if (next.type !== node.type) return false;
          id = next.attrs.page;
          draw();
          return true;
        },
        stopEvent: (event) => event.type === "mousedown" || event.type === "click" || event.type === "keydown",
        ignoreMutation: () => true,
        destroy: stop,
      };
    },
});

/** The card for a database: tab icon, the database's current name, the tab. */
const DatabaseLinkView = DatabaseLink.extend({
  addNodeView:
    () =>
    ({ node }) => {
      const dom = document.createElement("div");
      const button = dom.appendChild(document.createElement("button"));
      button.type = "button";
      button.className = "slot obj";
      let { database: id, tab } = node.attrs as { database: string | null; tab: string };
      let drawn: string | undefined;
      const draw = () => {
        const page = livePage(id);
        const known = page && isDatabase(page) ? page : null;
        const gone = !page && getState().pages.some((each) => each.id === id) ? "Database in Trash" : "Database not found";
        const [, label, icon] = VIEWS.find(([each]) => each === tab) ?? VIEWS[0];
        const text = known ? `${titleOf(known)}/${label}` : gone;
        if (drawn === `${icon}/${text}`) return;
        drawn = `${icon}/${text}`;
        button.innerHTML = iconSvg(icon);
        if (known) {
          const name = button.appendChild(document.createElement("b"));
          name.className = "cut";
          name.textContent = titleOf(known);
          button.append(label);
        } else button.append(gone);
      };
      button.onclick = () => {
        const page = livePage(id);
        if (id !== null && page && isDatabase(page)) void openDatabase(id, VIEWS.find(([each]) => each === tab)?.[0] ?? "table");
        else if (!page && getState().pages.some((each) => each.id === id)) set({ dialog: "trash" });
      };
      draw();
      const stop = subscribe(draw);
      return {
        dom,
        update: (next) => {
          if (next.type !== node.type) return false;
          ({ database: id, tab } = next.attrs as { database: string | null; tab: string });
          draw();
          return true;
        },
        stopEvent: (event) => event.type === "mousedown" || event.type === "click" || event.type === "keydown",
        ignoreMutation: () => true,
        destroy: stop,
      };
    },
});

const TextLinkView = TextLink.extend({
  addMarkView:
    () =>
    ({ mark }) => {
      const dom = document.createElement("a");
      const href = mark.attrs.href as string;
      const address = linkAddress(href);
      if (address !== null) dom.href = address; // Anything else is shown, but leads nowhere.
      dom.title = href;
      if (!href.startsWith(PAGE_LINK)) return { dom };
      const draw = () => {
        const id = href.slice(PAGE_LINK.length);
        const page = livePage(id);
        dom.title = page ? titleOf(page) : linkProblem(id)!;
        dom.classList.toggle("dead", !page);
      };
      draw();
      return { dom, ignoreMutation: (change) => change.type === "attributes", destroy: subscribe(draw) };
    },
});

export const extensions = makeExtensions({ callout: CalloutView, pageLink: PageLinkView, databaseLink: DatabaseLinkView, link: TextLinkView });
