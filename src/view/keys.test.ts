import { expect, test } from "bun:test";
import { commandOf, hasMod, isReload, shown } from "./keys.ts";

const press = (held: string, key: string, code = "") => ({
  key,
  code,
  metaKey: held.includes("cmd"),
  ctrlKey: held.includes("ctrl"),
  shiftKey: held.includes("shift"),
  altKey: held.includes("alt"),
});

test("a Mac uses Cmd and leaves undo to its menu", () => {
  const on = (held: string, key: string) => commandOf(press(held, key), true);
  expect([on("cmd", "k"), on("cmd", "N"), on("cmd", "\\")]).toEqual(["search", "new-page", "toggle-sidebar"]);
  for (const held of ["", "ctrl", "cmd ctrl", "cmd shift", "cmd alt"]) expect(on(held, "k")).toBeUndefined();
  for (const held of ["cmd", "cmd shift", "ctrl"]) expect(on(held, "z")).toBeUndefined();
  expect(on("cmd", "y")).toBeUndefined();
  expect([hasMod(press("cmd", "Enter"), true), hasMod(press("ctrl", "Enter"), true)]).toEqual([true, false]);
  expect(shown("⇧⌘S", true)).toBe("⇧⌘S");
});

test("Windows and Linux use Ctrl, for undo and redo too", () => {
  const on = (held: string, key: string, code?: string) => commandOf(press(held, key, code), false);
  expect([on("ctrl", "k"), on("ctrl", "n"), on("ctrl", "\\")]).toEqual(["search", "new-page", "toggle-sidebar"]);
  expect([on("ctrl", "z"), on("ctrl shift", "Z"), on("ctrl", "y")]).toEqual(["undo", "redo", "redo"]);
  expect([on("ctrl", "क", "KeyK"), on("ctrl", "ॉ", "Backslash")]).toEqual(["search", "toggle-sidebar"]); // A Hindi keyboard.
  for (const held of ["", "cmd", "cmd ctrl", "ctrl shift", "ctrl alt"]) expect(on(held, "k")).toBeUndefined(); // Ctrl+Alt is AltGr.
  expect([hasMod(press("cmd", "Enter"), false), hasMod(press("ctrl", "Enter"), false)]).toEqual([false, true]);
  expect(["⌘K", "⇧⌘S", "⌘↩", "⌘\\"].map((keys) => shown(keys, false))).toEqual(["Ctrl+K", "Ctrl+Shift+S", "Ctrl+Enter", "Ctrl+\\"]);
});

test("the browser's Reload keys are known off the Mac, but not AltGr+R", () => {
  const on = (held: string, key: string, code: string, mac = false) => isReload(press(held, key, code), mac);
  expect([on("", "F5", "F5"), on("ctrl", "r", "KeyR"), on("ctrl shift", "R", "KeyR")]).toEqual([true, true, true]);
  expect([on("ctrl alt", "₹", "KeyR"), on("", "r", "KeyR"), on("ctrl", "r", "KeyR", true)]).toEqual([false, false, false]);
});
