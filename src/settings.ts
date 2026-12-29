import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Look, Settings } from "./api.ts";
import { SIDEBAR } from "./sidebar.ts";
import { ACCENTS, HEX, MODES, PLAIN } from "./theme.ts";

export type Stored = Settings & { folder: string | null };

const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): T =>
  allowed.includes(value as T) ? (value as T) : allowed[0]!;

const percent = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? Math.round(Math.min(100, Math.max(0, value))) : 0);

/** The first versions kept a name here, such as "grey". */
const readLook = (value: unknown): Look => {
  const saved = Object(value) as Record<string, unknown>;
  const colours = Array.isArray(saved.colours) ? saved.colours.filter((each): each is string => typeof each === "string" && HEX.test(each)).slice(0, 3) : [];
  return {
    mode: oneOf(saved.mode, MODES),
    colours: colours.length > 0 ? colours : PLAIN.colours,
    strength: percent(saved.strength),
    grain: percent(saved.grain),
  };
};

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
    look: readLook(saved.look),
    accent: oneOf(saved.accent, ACCENTS),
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
