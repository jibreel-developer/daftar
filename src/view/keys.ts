import type { Command } from "../api.ts";

type Keys = Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">;

export const isMac = /^Mac/.test(navigator.platform);

/** Cmd on a Mac, Ctrl elsewhere. */
export const hasMod = (event: Pick<Keys, "metaKey" | "ctrlKey">, mac = isMac) => (mac ? event.metaKey : event.ctrlKey);

/** A shortcut as this computer writes it: "⇧⌘S" on a Mac, "Ctrl+Shift+S" elsewhere. */
export const shown = (keys: string, mac = isMac) =>
  mac ? keys : keys.replace(/^(⇧?)⌘/, (_, shift) => (shift ? "Ctrl+Shift+" : "Ctrl+")).replace("↩", "Enter");

/** On Windows the browser's own Reload keys work in the page. Ctrl+Alt is AltGr there, which types letters. */
export const isReload = (event: Keys, mac = isMac) =>
  !mac && !event.altKey && (event.key === "F5" || (event.ctrlKey && event.code === "KeyR"));

const COMMANDS: Record<string, Command> = { k: "search", n: "new-page", "\\": "toggle-sidebar" };

/** The command of a key press. Undo and Redo only off the Mac, where no menu has them. */
export const commandOf = (event: Keys, mac = isMac): Command | undefined => {
  if (event.altKey || event.metaKey !== mac || event.ctrlKey === mac) return;
  // Windows and Linux keep the letters of a Hindi keyboard while Ctrl is down, so there the place of the key counts.
  const latin = mac || event.key.charCodeAt(0) < 128;
  const key = (latin ? event.key : event.code.replace("Key", "").replace("Backslash", "\\")).toLowerCase();
  if (!mac && key === "z") return event.shiftKey ? "redo" : "undo";
  if (event.shiftKey) return;
  return !mac && key === "y" ? "redo" : COMMANDS[key];
};
