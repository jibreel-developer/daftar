import type { Command } from "../api.ts";

type Keys = Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">;

export const isMac = /^Mac/.test(navigator.platform);

/** Cmd on a Mac, Ctrl elsewhere. */
export const hasMod = (event: Pick<Keys, "metaKey" | "ctrlKey">, mac = isMac) => (mac ? event.metaKey : event.ctrlKey);

/** A shortcut as this computer writes it: "⇧⌘S" on a Mac, "Ctrl+Shift+S" elsewhere. "⌃" is Ctrl on both. */
export const shown = (keys: string, mac = isMac) =>
  mac ? keys : keys.replace(/^(⇧?)⌘/, (_, shift) => (shift ? "Ctrl+Shift+" : "Ctrl+")).replace("⌃", "Ctrl+").replace("↩", "Enter");

/** On Windows the browser's own Reload keys work in the page. Ctrl+Alt is AltGr there, which types letters. */
export const isReload = (event: Keys, mac = isMac) =>
  !mac && !event.altKey && (event.key === "F5" || (event.ctrlKey && event.code === "KeyR"));

const COMMANDS: Record<string, Command> = { k: "search", n: "new-page", "\\": "toggle-sidebar" };
/** Of the projects. A Mac's menu bar has them and sends the command, so there the page leaves them alone. */
const PROJECT_COMMANDS: Record<string, Command> = { p: "all-projects", "⇧n": "new-project" };

/** The command of a key press. Undo and Redo only off the Mac, where no menu has them. */
export const commandOf = (event: Keys, mac = isMac): Command | undefined => {
  if (event.altKey || event.metaKey !== mac || event.ctrlKey === mac) return;
  // Windows and Linux keep the letters of a Hindi keyboard while Ctrl is down, so there the place of the key counts.
  const latin = mac || event.key.charCodeAt(0) < 128;
  const key = (latin ? event.key : event.code.replace("Key", "").replace("Backslash", "\\")).toLowerCase();
  if (!mac && key === "z") return event.shiftKey ? "redo" : "undo";
  const digit = !mac && !event.shiftKey && /^Digit([1-9])$/.exec(event.code)?.[1]; // By its place, as some keyboards put a sign there.
  if (digit) return `project-${digit}` as Command;
  const ofProjects = mac ? undefined : PROJECT_COMMANDS[(event.shiftKey ? "⇧" : "") + key];
  if (ofProjects || event.shiftKey) return ofProjects;
  return !mac && key === "y" ? "redo" : COMMANDS[key];
};
