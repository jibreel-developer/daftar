import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { isIme } from "./ime.ts";
import { commandOf, isMac, isReload } from "./keys.ts";
import { getState, runCommand, sidebarShown, start, toggleSidebar } from "./store.ts";

// The default menu offers Reload, which would drop unsaved text, and opening links in this window.
document.addEventListener("contextmenu", (event) => {
  const at = event.target as HTMLElement;
  if (at.closest("a") || !(at.isContentEditable || at.closest("input:not([type=checkbox]), textarea"))) event.preventDefault();
});
// Nothing may navigate this window: not a link, not a file dropped on it.
for (const type of ["click", "auxclick"])
  document.addEventListener(type, (event) => (event.target as Element).closest("a") && event.preventDefault());
for (const type of ["dragover", "drop"]) document.addEventListener(type, (event) => event.preventDefault());

// Enter held down on a button or a title that opens a page or moves on must not go on in the text that then has the
// focus, where it would add empty lines. In the text or in the cells of a table it may repeat.
let pressed: EventTarget | null = null;
document.addEventListener(
  "keydown",
  (event) => {
    document.documentElement.toggleAttribute("data-keys", true); // Nothing moves when the keyboard asks for it. Here, as a menu keeps its keys to itself.
    if (!event.repeat) pressed = event.target;
    else if (event.key === "Enter" && event.target !== pressed && (event.target as HTMLElement).isContentEditable) {
      event.preventDefault();
      event.stopPropagation();
    }
  },
  true,
);

// Windows and Linux put their own title bar above the page, so nothing needs room for the Mac's window buttons.
document.documentElement.toggleAttribute("data-titlebar", !isMac);

// The Mac's menu bar has these too. WebKit offers a key to the page first, and to the menu only if it is not used here.
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !isIme(event) && !event.defaultPrevented && getState().narrow && sidebarShown(getState())) toggleSidebar(false);
  if (isReload(event)) event.preventDefault(); // It would drop unsaved text.
  const command = commandOf(event);
  if (!command) return;
  if ((command === "undo" || command === "redo") && event.defaultPrevented) return; // The text or the title did it.
  event.preventDefault();
  runCommand(command);
});
document.addEventListener("pointerdown", () => document.documentElement.removeAttribute("data-keys"), true);
// A press on a strip that moves the window must leave the page alone. WebKit lets a selection start even where
// user-select is none, and AppKit swallows the release while it moves the window, so WebKit would keep selecting
// as the mouse moves on, from the strip into the page. Not pressed, nothing is selected and the focus stays.
document.addEventListener("mousedown", (event) => {
  const at = event.target as Element;
  if (at.closest(".electrobun-webkit-app-region-drag") && !at.closest(".electrobun-webkit-app-region-no-drag")) event.preventDefault();
});

start();
createRoot(document.getElementById("root")!).render(<App />);
