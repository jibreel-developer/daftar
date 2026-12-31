import { expect, mock, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { changeProject, folderNameOf, readProject, soon } from "./project.ts";

test("a project's name becomes a folder name that every system accepts", () => {
  for (const [name, folder] of [
    ["Studio handbook", "Studio handbook"],
    ["पुरानी डायरी 😀", "पुरानी डायरी 😀"],
    ["a/b\\c:d*e?f\"g<h>i|j", "a b c d e f g h i j"],
    ["../../etc", "etc"],
    ["..", "Project"],
    ["///", "Project"],
    [".hidden", "hidden"],
    ["ends with dots. . .", "ends with dots"],
    ["two\n lines\u0000\u202e", "two lines"],
    ["CON", "_CON"],
    ["nul.txt", "_nul.txt"],
    ["com1 .x", "_com1 .x"],
    ["LPT¹", "_LPT¹"],
    ["Console", "Console"],
    ["Notes.app", "Notes app"],
    ["\ud800x", "\ufffdx"],
    ["Cafe\u0301", "Caf\u00e9"],
    ["x".repeat(300), "x".repeat(120)],
    ["😀".repeat(80), "😀".repeat(30)],
    [`${"x".repeat(119)}. y`, "x".repeat(119)], // No dot is left at the cut.
  ] as const)
    expect(folderNameOf(name)).toBe(folder);
});

test("a disk that does not answer, or fails, holds nothing up", async () => {
  expect(await soon(new Promise(() => {}), "late", 10)).toBe("late");
  expect(await soon(Promise.reject(new Error("no disk")), "failed")).toBe("failed");
  expect(await soon(Promise.resolve("read"), "late")).toBe("read");
});

const temp = () => fs.mkdtempSync(join(tmpdir(), "daftar-project-"));

// Making a link needs special rights on Windows.
test.skipIf(process.platform === "win32")("a link put in the place of daftar.json after it was looked at is not followed", async () => {
  const folder = temp();
  const [file, theirs] = [join(folder, "daftar.json"), join(folder, "theirs.json")];
  fs.writeFileSync(theirs, JSON.stringify({ name: "theirs", secret: 1 }));
  const plain = fs.lstatSync(theirs);
  fs.symlinkSync(theirs, file);
  const { lstat } = fs.promises;
  const look = spyOn(fs.promises, "lstat").mockImplementation((async (path: string) => (path === file ? plain : lstat(path))) as never);
  try {
    expect(await readProject(folder)).toMatchObject({ read: false, name: expect.not.stringContaining("theirs") });
  } finally {
    look.mockRestore();
  }
  const real = { ...fs };
  mock.module("node:fs", () => ({ ...real, lstatSync: (path: string, how: never) => (path === file ? plain : real.lstatSync(path, how)) }));
  try {
    expect(() => changeProject(folder, (saved) => ({ ...saved, name: "x" }))).toThrow();
  } finally {
    mock.module("node:fs", () => real);
  }
  expect(fs.readdirSync(folder).sort()).toEqual(["daftar.json", "theirs.json"]);
  expect(JSON.parse(fs.readFileSync(theirs, "utf8"))).toEqual({ name: "theirs", secret: 1 });
  fs.rmSync(folder, { recursive: true });
});

test("a daftar.json of very many levels does not grow when it is changed", async () => {
  const folder = temp();
  const file = join(folder, "daftar.json");
  const deep = `{"name":"old","later":${"[".repeat(10_000)}${"]".repeat(10_000)}}`;
  fs.writeFileSync(file, deep);
  changeProject(folder, (saved) => ({ ...saved, name: "new" }));
  expect(fs.readFileSync(file, "utf8")).toBe(deep.replace("old", "new"));
  expect((await readProject(folder)).name).toBe("new");
  fs.rmSync(folder, { recursive: true });
});
