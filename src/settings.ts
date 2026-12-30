import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Settings, Theme } from "./api.ts";
import { oneOf, readTheme, replaceFile } from "./project.ts";
import { PANEL, SIDEBAR } from "./sidebar.ts";
import { PLAIN } from "./theme.ts";

type StoredProject = {
  folder: string;
  lastPage: string | null;
  /** The colours of the whole app, from before projects had their own. Here until they are in this project's daftar.json. */
  old?: Theme;
};
/** `folder` is the open project's. It is always in the list. */
export type Stored = Settings & { folder: string | null; projects: readonly StoredProject[] };

const isPath = (value: unknown): value is string => typeof value === "string" && value !== "";
const pageIn = (saved: Record<string, unknown>) => (typeof saved.lastPage === "string" ? saved.lastPage : null);
/** Nothing for the grey that every project starts with. */
const oldTheme = (saved: Record<string, unknown>) => {
  const old = readTheme(saved);
  return JSON.stringify(old) === JSON.stringify({ look: PLAIN, accent: "graphite" }) ? {} : { old };
};

/** A stored width within its limits, or undefined when it is no number. */
const widthIn = (value: unknown, { min, max }: { min: number; max: number }) =>
  typeof value === "number" && Number.isFinite(value) ? Math.round(Math.min(max, Math.max(min, value))) : undefined;

/**
 * Each value falls back on its own, so an old file keeps whatever is still readable. `damaged`: there is a file, but
 * nothing in it can be read. It must be set aside before the first write, or the list of projects in it is lost.
 */
export const readSettings = (file: string): { settings: Stored; damaged: boolean } => {
  let saved: Record<string, unknown> = {};
  let damaged = false;
  try {
    const json: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof json !== "object" || json === null || Array.isArray(json)) throw new Error("it holds no settings");
    saved = json as Record<string, unknown>;
  } catch (error) {
    damaged = (error as { code?: string }).code !== "ENOENT"; // Else it is the first launch.
  }
  const panelWidth = widthIn(saved.panelWidth, PANEL);
  const projects = new Map<string, StoredProject>();
  for (const each of Array.isArray(saved.projects) ? saved.projects.map(Object) : [])
    if (isPath(each.folder) && !projects.has(each.folder))
      projects.set(each.folder, { folder: each.folder, lastPage: pageIn(each), ...oldTheme(Object(each.old)) });
  const folder = isPath(saved.folder) ? saved.folder : null;
  // Before projects there was one folder, and its last page and colours stood beside it.
  if (folder !== null && !projects.has(folder)) projects.set(folder, { folder, lastPage: pageIn(saved), ...oldTheme(saved) });
  const settings: Stored = {
    folder,
    projects: [...projects.values()],
    theme: oneOf(saved.theme, ["system", "light", "dark"]),
    sidebarWidth: widthIn(saved.sidebarWidth, SIDEBAR) ?? SIDEBAR.initial,
    ...(panelWidth !== undefined && { panelWidth }),
    sidebarOpen: saved.sidebarOpen !== false,
  };
  return { settings, damaged };
};

export const writeSettings = (file: string, settings: Stored) => {
  mkdirSync(dirname(file), { recursive: true });
  replaceFile(file, JSON.stringify(settings));
};
