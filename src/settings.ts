import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Settings } from "./api.ts";
import { SIDEBAR } from "./sidebar.ts";

export type Stored = Settings & { folder: string | null };

const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): T =>
  allowed.includes(value as T) ? (value as T) : allowed[0]!;

/** Each value falls back on its own, so an old or damaged file keeps whatever is still readable. */
export const readSettings = (file: string): Stored => {
  let saved: Record<string, unknown> = {};
  try {
    saved = Object(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    // First launch, or an unreadable file: the user picks the folder again.
  }
  const width = typeof saved.sidebarWidth === "number" && Number.isFinite(saved.sidebarWidth) ? saved.sidebarWidth : SIDEBAR.initial;
  return {
    folder: typeof saved.folder === "string" ? saved.folder : null,
    look: oneOf(saved.look, ["teal", "plum"]),
    theme: oneOf(saved.theme, ["system", "light", "dark"]),
    sidebarWidth: Math.round(Math.min(SIDEBAR.max, Math.max(SIDEBAR.min, width))),
    sidebarOpen: saved.sidebarOpen !== false,
    lastPage: typeof saved.lastPage === "string" ? saved.lastPage : null,
  };
};

export const writeSettings = (file: string, settings: Stored) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(settings));
  renameSync(`${file}.tmp`, file);
};
