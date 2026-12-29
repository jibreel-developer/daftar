import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, promises, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { Look, Theme } from "./api.ts";
import { databaseIn } from "./notebook.ts";
import { PAGE_ICONS, type PageIcon } from "./pages.ts";
import { letters, plainLine } from "./text.ts";
import { ACCENTS, HEX, MODES, PLAIN } from "./theme.ts";

/** A project is a notebook folder. Its name, icon and colours are in this file, so they travel with it. */
const fileIn = (folder: string) => join(folder, "daftar.json");
/** Far more than it ever needs. The folder may come from someone else. */
const MOST = 64 * 1024;

type Saved = Record<string, unknown>;
/** `read` is false when the file could not be read just now, so what is here may not be what is in it. */
export type Project = { name: string; icon: PageIcon; found: boolean; read: boolean } & Theme;

export const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): T =>
  allowed.includes(value as T) ? (value as T) : allowed[0]!;
const percent = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? Math.round(Math.min(100, Math.max(0, value))) : 0);

/** The first versions kept a name in `look`, such as "grey". */
export const readTheme = (saved: Saved): Theme => {
  const look = Object(saved.look) as Saved;
  const colours = Array.isArray(look.colours) ? look.colours.filter((each): each is string => typeof each === "string" && HEX.test(each)).slice(0, 3) : [];
  return {
    look: {
      mode: oneOf(look.mode, MODES),
      colours: colours.length > 0 ? colours : PLAIN.colours,
      strength: percent(look.strength),
      grain: percent(look.grain),
    } satisfies Look,
    accent: oneOf(saved.accent, ACCENTS),
  };
};

export const projectName = (name: string) => plainLine(name, 80);

/** Null for a damaged file. */
const parse = (text: string): Saved | null => {
  try {
    const saved: unknown = JSON.parse(text);
    if (typeof saved === "object" && saved !== null && !Array.isArray(saved)) return saved as Saved;
  } catch {}
  return null;
};
/** Only a real file: anything else may lead elsewhere, or never end. */
const fits = (stat: { isFile: () => boolean; size: number } | undefined) => stat?.isFile() === true && stat.size <= MOST;
/** A link or a pipe put there after `lstat` said it is a file is not followed, nor waited for. Windows has neither flag. */
const ONLY_HERE = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

/** `work`, or `otherwise` when it fails or the disk does not answer: a lost network disk can take minutes. */
export const soon = <A>(work: Promise<A>, otherwise: A, ms = 1000): Promise<A> => {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<A>((resolve) => (timer = setTimeout(resolve, ms, otherwise)));
  return Promise.race([work.catch(() => otherwise), late]).finally(() => clearTimeout(timer));
};

/** Reads still on their way. A dead disk then holds one of them, not one more each time until no other disk gets a turn. */
const running = new Map<string, Promise<unknown>>();
const once = <A>(key: string, work: () => Promise<A>): Promise<A> => {
  const known = running.get(key) as Promise<A> | undefined;
  if (known) return known;
  const going = work().finally(() => void (running.get(key) === going && running.delete(key)));
  running.set(key, going);
  return going;
};

/** Where a folder really is: the same one can be named through a link, or in other capitals. */
export const realOf = (folder: string) => soon(once(`real ${folder}`, () => promises.realpath(folder)), folder);

/** Never fails: each part falls back alone. `old` are colours that could not be put in the file yet. */
export const readProject = async (folder: string, old?: Theme): Promise<Project> => {
  const file = fileIn(folder);
  const there = once(databaseIn(folder), async () => (await promises.lstat(databaseIn(folder))).isFile());
  const reading = once(file, async () => {
    await there.catch(() => {}); // First this, so a dead disk holds one read and not two.
    const stat = await promises.lstat(file).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (!fits(stat || undefined)) return {};
    const open = await promises.open(file, ONLY_HERE);
    try {
      return (fits(await open.stat()) && parse(await open.readFile("utf8"))) || {};
    } finally {
      await open.close();
    }
  });
  const [found, saved] = await Promise.all([soon(there, false), soon<Saved | null>(reading, null)]);
  return {
    name: projectName(typeof saved?.name === "string" ? saved.name : "") || projectName(basename(folder)) || folder,
    icon: typeof saved?.icon === "string" && Object.hasOwn(PAGE_ICONS, saved.icon) ? (saved.icon as PageIcon) : "book",
    found,
    read: saved !== null,
    ...readTheme({ ...old, ...saved }),
  };
};

/** Moves a file that cannot be used to <name>.bak beside it, or <name>.2.bak and so on: an older one is never overwritten. */
export const setAside = (file: string) => {
  let aside = `${file}.bak`;
  for (let n = 2; lstatSync(aside, { throwIfNoEntry: false }); n++) aside = `${file}.${n}.bak`;
  renameSync(file, aside);
  return aside;
};

/** Writes the whole file or none of it. */
export const replaceFile = (file: string, text: string) => {
  const next = `${file}.tmp`;
  rmSync(next, { force: true });
  try {
    const out = openSync(next, "wx"); // Never through a link that someone put there.
    try {
      writeFileSync(out, text);
      fsyncSync(out); // Else a power cut could leave the new name with nothing in it.
    } finally {
      closeSync(out);
    }
    for (let tries = 1; ; tries++)
      try {
        return renameSync(next, file);
      } catch (error) {
        // Windows refuses for a moment while another app, such as a virus scanner, reads the file.
        if (tries === 5 || !["EPERM", "EACCES", "EBUSY"].includes((error as { code?: string }).code ?? "")) throw error;
        Bun.sleepSync(20 * tries);
      }
  } catch (error) {
    rmSync(next, { force: true });
    throw error;
  }
};

const readNow = (file: string) => {
  const open = openSync(file, ONLY_HERE);
  try {
    return fits(fstatSync(open)) ? parse(readFileSync(open, "utf8")) : null;
  } finally {
    closeSync(open);
  }
};

/** Changes parts of the file. What a newer Daftar keeps there stays. Without waiting inside, so no two changes mix. */
export const changeProject = (folder: string, change: (saved: Saved) => Saved) => {
  const file = fileIn(folder);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  // Fails when the file cannot be read just now: writing would lose what is in it.
  const saved = !stat ? {} : fits(stat) ? readNow(file) : null;
  const text = JSON.stringify(change(saved ?? {})); // Not indented: a file of many levels would grow a thousand times.
  const aside = saved === null ? setAside(file) : null;
  try {
    replaceFile(file, text);
  } catch (error) {
    if (aside) renameSync(aside, file);
    throw error;
  }
  running.delete(file); // A read that began before this has the old text.
};

/** What the page changed since it was `shown` colours that are not the file's; the rest as in the file. */
export const changedTheme = (file: Theme, shown: Theme, next: Theme): Theme => {
  const pick = <A>(file: A, shown: A, next: A) => (JSON.stringify(shown) === JSON.stringify(next) ? file : next);
  const part = <K extends keyof Look>(key: K) => pick(file.look[key], shown.look[key], next.look[key]);
  return {
    look: { mode: part("mode"), colours: part("colours"), strength: part("strength"), grain: part("grain") },
    accent: pick(file.accent, shown.accent, next.accent),
  };
};

/** A folder name for a project that macOS, Windows and Linux all accept, and that does not hide the folder. */
export const folderNameOf = (name: string) => {
  const trimmed = (text: string) => text.replace(/^[\s.]+|[\s.]+$/g, "");
  let clean = trimmed(plainLine(name.normalize("NFC").toWellFormed().replace(/[<>:"/\\|?*]+/g, " "), Infinity).replace(/\s+/g, " "));
  let cut = "";
  // Counted in bytes, as most disks do: a Hindi letter takes three or more.
  for (const { segment } of letters.segment(clean)) {
    if (Buffer.byteLength(cut + segment) > 120) break;
    cut += segment;
  }
  clean = trimmed(cut).replace(/\.app$/i, " app"); // The Mac would show it as an app.
  if (/^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[0-9¹²³])\s*(\.|$)/i.test(clean)) clean = `_${clean}`;
  return clean || "Project";
};
