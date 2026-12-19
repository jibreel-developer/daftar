import { expect, spyOn, test } from "bun:test";
import { makeSaver, type SaveStatus } from "./saver.ts";

/** A page whose text is `page.text`, saved to `disk`. Set `page.broken` to make saves fail. */
const setup = (delay = 10) => {
  const page = { text: "", broken: false, slow: 0 };
  const disk: string[] = [];
  const shown: SaveStatus[] = [];
  const saver = makeSaver(
    async () => {
      const { text } = page;
      await Bun.sleep(page.slow);
      if (page.broken) throw new Error("disk full");
      disk.push(text);
    },
    (status) => shown.push(status),
    delay,
  );
  const type = (text: string) => {
    page.text += text;
    saver.edited();
  };
  return { page, disk, shown, saver, type };
};

test("typing is saved after a pause, in one go", async () => {
  const { disk, shown, type } = setup();
  for (const letter of "नमस्ते") type(letter);
  expect(disk).toEqual([]);
  await Bun.sleep(30);
  expect(disk).toEqual(["नमस्ते"]);
  expect(shown.at(-1)).toBe("saved");
});

test("typing without a pause still saves", async () => {
  const { disk, type } = setup(20);
  for (let i = 0; i < 20; i++) {
    type("a");
    await Bun.sleep(5);
  }
  expect(disk.length).toBeGreaterThan(1);
});

test("flush saves at once, and does nothing when nothing changed", async () => {
  const { disk, saver, type } = setup(10_000);
  type("a");
  expect(await saver.flush()).toBeNull();
  expect(await saver.flush()).toBeNull();
  expect(disk).toEqual(["a"]);
});

test("text typed during a save is saved too, in order, before flush returns", async () => {
  const { page, disk, saver, type } = setup(10_000);
  page.slow = 10;
  type("a");
  const first = saver.flush();
  await Bun.sleep(2);
  type("b");
  expect(await saver.flush()).toBeNull();
  await first;
  expect(disk).toEqual(["a", "ab"]);
  expect(saver.isDirty()).toBe(false);
});

test("a failed save is reported, kept, and saved by Retry", async () => {
  const { page, disk, shown, saver, type } = setup(10_000);
  page.broken = true;
  type("a");
  expect(await saver.flush()).toBe("disk full");
  expect(await saver.flush()).toBe("disk full"); // Still not saved, so still an error.
  expect(shown.at(-1)).toEqual({ error: "disk full" });
  expect(saver.isDirty()).toBe(true);
  page.broken = false;
  expect(await saver.flush()).toBeNull();
  expect(disk).toEqual(["a"]);
});

test("after a failure typing tries again by itself, and the error stays until it works", async () => {
  const { page, disk, shown, saver, type } = setup();
  page.broken = true;
  type("a");
  await saver.flush();
  shown.length = 0;
  type("b");
  expect(shown).toEqual([]);
  page.broken = false;
  await Bun.sleep(30);
  expect(disk).toEqual(["ab"]);
  expect(shown).toEqual(["saved"]);
});

test("an error while showing the state never stops the saving", async () => {
  const disk: string[] = [];
  let text = "";
  let broken = true;
  const saver = makeSaver(
    async () => void disk.push(text),
    () => {
      if (broken) throw new Error("the screen is gone");
    },
    5,
  );
  const log = spyOn(console, "error").mockImplementation(() => {});
  const type = (next: string) => {
    text = next;
    saver.edited();
  };
  type("a");
  expect(await saver.flush()).toBeNull();
  type("b");
  await Bun.sleep(20); // By the timer.
  broken = false;
  type("c");
  expect(await saver.flush()).toBeNull();
  expect(disk).toEqual(["a", "b", "c"]);
  log.mockRestore();
});
