import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import Electrobun, { ApplicationMenu, BrowserWindow, Utils } from "electrobun/main";
import { Effect, Layer, ManagedRuntime, Queue } from "effect";
import { RpcServer } from "effect/rpc";
import { Api, Command, makeBridge, serverProtocol } from "./api.ts";
import { makeClosing } from "./closing.ts";
import { handlers } from "./engine.ts";
import { keepAtLeast, showDesktop } from "./window.ts";

const mac = process.platform === "darwin";

// Only the Mac gets a menu. Electrobun has none on Linux, and on Windows its Cut, Copy and Paste do not reach the page.
// There the page handles all shortcuts itself, and closing the window quits.
if (mac)
  ApplicationMenu.setApplicationMenu([
    { label: "Daftar", submenu: [{ role: "hide", accelerator: "h" }, { role: "quit", accelerator: "q" }] },
    {
      label: "File",
      submenu: [
        { label: "New Page", action: "new-page", accelerator: "n" },
        { label: "New Project", action: "new-project", accelerator: "cmdorctrl+shift+n" },
      ],
    },
    {
      label: "Edit",
      submenu: [
        // Not the native roles: WebKit keeps one undo list for the whole window, across pages.
        { label: "Undo", action: "undo", accelerator: "z" },
        { label: "Redo", action: "redo", accelerator: "cmdorctrl+shift+z" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        { label: "Search", action: "search", accelerator: "k" },
        { label: "Show or Hide Sidebar", action: "toggle-sidebar", accelerator: "\\" },
      ],
    },
    {
      label: "Project",
      submenu: [
        { label: "All Projects", action: "all-projects", accelerator: "p" },
        { type: "separator" },
        // A key without a modifier gets Cmd. With one it gets only that, so these are Ctrl+1 to Ctrl+9.
        ...Array.from({ length: 9 }, (_, at) => ({ label: `Project ${at + 1}`, action: `project-${at + 1}`, accelerator: `ctrl+${at + 1}` })),
      ],
    },
    { label: "Window", submenu: [{ role: "minimize", accelerator: "m" }, { role: "close", accelerator: "w" }] },
  ]);

const commands = Effect.runSync(Queue.unbounded<Command>());
Electrobun.events.on("application-menu-clicked", (event: any) => {
  const command = Command.literals.find((each) => each === event?.data?.action);
  if (command) Queue.offerUnsafe(commands, command);
});

const bridge = makeBridge();
const window = new BrowserWindow({
  title: "Daftar",
  url: "views://main/index.html",
  frame: { width: 1200, height: 800 },
  ...(mac && {
    titleBarStyle: "hiddenInset", // The sidebar leaves room for the window buttons.
    trafficLightOffset: { x: 6, y: 14 }, // In line with the buttons of the sidebar's top strip and of the page's header.
  }),
  rpc: bridge.rpc,
  // This page can reach the engine, so it must never be replaced by a web page.
  navigationRules: JSON.stringify(["^*", "views://main/*"]),
});

/** Where the window buttons are with `trafficLightOffset`, from the top left. */
let lights: { x: number; y: number } | null = null;
const setTitle = (title: string) => {
  const placed = mac && !window.isFullScreen(); // There the buttons are not in the window.
  if (placed) lights ??= window.getWindowButtonPosition();
  window.setTitle(title); // The Mac puts the buttons back in their own place, at once.
  if (placed && lights) window.setWindowButtonPosition(lights.x, lights.y);
};

if (mac) keepAtLeast(window.ptr, 560, 420);

// Closing: veto the native close, let the UI flush, close the database, then really quit.
const closing = makeClosing({
  ask: (detail, sure) =>
    agreesToLose(
      "Quit without saving",
      detail,
      sure ? undefined : "If you quit now, your latest changes may be lost.",
    ),
  finish: () => void finish(), // Not awaited: it tears down the runtime that may be running this call.
});
let finished = false;

const runtime = ManagedRuntime.make(
  RpcServer.layer(Api).pipe(
    Layer.provide(
      handlers({
        settingsFile: join(Utils.paths.userData, "settings.json"),
        pickFolder: async (current) => {
          const parent = current && dirname(current);
          const [folder] = await Utils.openFileDialog({
            // Must be absolute: a "~" is not expanded and lands inside the app bundle.
            startingFolder: parent && existsSync(parent) ? parent : Utils.paths.documents,
            canChooseFiles: false,
            canChooseDirectory: true,
            allowsMultipleSelection: false,
          });
          return folder || null;
        },
        closeRequested: closing.requested,
        closeSeen: closing.seen,
        openExternal: (url) => Utils.openExternal(url),
        setTitle,
        setBackdrop: (backdrop) => mac && showDesktop(window.ptr, backdrop),
        nextCommand: Queue.take(commands),
        confirmDiscard: (reason) => agreesToLose("Discard changes", reason),
        flushed: closing.flushed,
      }),
    ),
    Layer.provide(serverProtocol(bridge)),
  ),
);

async function agreesToLose(action: string, detail: string, message = "Your latest changes are not saved and will be lost.") {
  const { response } = await Utils.showMessageBox({
    type: "warning",
    title: "Daftar",
    message,
    detail,
    buttons: ["Keep editing", action],
    defaultId: 0,
    cancelId: 0,
  });
  return response === 1;
}

async function finish() {
  if (finished) return;
  finished = true;
  await runtime.dispose().catch((error) => console.error("Closing the notebook failed", error));
  Utils.quit();
}

const vetoUntilFlushed = (event: any) => {
  if (finished) return;
  event.response = { allow: false };
  closing.request();
};
Electrobun.events.on("before-quit", vetoUntilFlushed);
window.on("will-close", vetoUntilFlushed);

await runtime.context();
