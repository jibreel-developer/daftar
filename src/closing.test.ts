import { expect, test } from "bun:test";
import { makeClosing } from "./closing.ts";

const setup = (answers: boolean[] = [], ask?: () => Promise<boolean>) => {
  const asked: string[] = [];
  let quits = 0;
  const closing = makeClosing({
    ask: async (detail, sure) => (asked.push(`${detail} ${sure}`), ask ? ask() : (answers.shift() ?? false)),
    finish: () => void quits++,
    answerIn: 20,
    patience: 60,
  });
  return { closing, asked, quits: () => quits };
};

test("a UI that answers is never called unresponsive, however long it saves", async () => {
  const { closing, asked, quits } = setup();
  const wish = closing.requested();
  closing.request();
  await wish;
  closing.seen();
  closing.request(); // Asking again at once changes nothing.
  await Bun.sleep(50);
  expect([asked, quits()]).toEqual([[], 0]);
  void closing.flushed(null);
  expect(quits()).toBe(1);
});

test("a UI that does not answer, or hangs later, does not trap the user", async () => {
  const silent = setup([false, true]);
  void silent.closing.requested();
  silent.closing.request();
  await Bun.sleep(40);
  expect([silent.asked, silent.quits()]).toEqual([["The editor is not responding. false"], 0]);
  silent.closing.request();
  await Bun.sleep(40);
  expect(silent.quits()).toBe(1);

  const hangs = setup([true]);
  void hangs.closing.requested();
  hangs.closing.request();
  hangs.closing.seen();
  await Bun.sleep(80);
  expect(hangs.asked).toEqual([]);
  hangs.closing.request();
  await Bun.sleep(5);
  expect([hangs.asked, hangs.quits()]).toEqual([["Daftar is still saving. false"], 1]);
});

test("a failed save asks first, and keeping the app open allows closing again", async () => {
  const { closing, asked, quits } = setup([false, true]);
  void closing.requested();
  closing.request();
  closing.seen();
  await closing.flushed("disk full");
  expect([asked, quits()]).toEqual([["disk full true"], 0]);
  const again = closing.requested();
  closing.request();
  await again;
  closing.seen();
  void closing.flushed("disk full");
  await Bun.sleep(5);
  expect(quits()).toBe(1);
});

test("without an editor it closes at once", () => {
  const { closing, quits } = setup();
  closing.request();
  expect(quits()).toBe(1);
});

test("a dialog that fails keeps the app open, and closing still works", async () => {
  let broken = true;
  const { closing, asked, quits } = setup([], async () => {
    if (broken) throw new Error("no dialog");
    return true;
  });
  void closing.requested();
  closing.request();
  closing.seen();
  await closing.flushed("disk full");
  expect(quits()).toBe(0);
  broken = false;
  void closing.requested();
  closing.request();
  closing.seen();
  void closing.flushed("disk full");
  await Bun.sleep(5);
  expect([asked.length, quits()]).toEqual([2, 1]);
});

test("only one quit dialog at a time", async () => {
  const answer = Promise.withResolvers<boolean>();
  const { closing, asked, quits } = setup([], () => answer.promise);
  void closing.requested();
  closing.request();
  await Bun.sleep(40); // The editor did not answer in time: asked once.
  const failed = closing.flushed("disk full"); // Its late error waits for that same answer.
  await Bun.sleep(5);
  expect(asked).toEqual(["The editor is not responding. false"]);
  answer.resolve(false);
  await failed;
  expect(quits()).toBe(0);
});

test("after keeping a failed save open and editing on, the next quit choice quits at once", async () => {
  const { closing, asked, quits } = setup([false, true]);
  // The UI as it runs: waits for the wish, says it saw it, fails to save, reports.
  void (async () => {
    for (;;) {
      await closing.requested();
      closing.seen();
      await Bun.sleep(1);
      await closing.flushed("Not saved");
    }
  })();
  await Bun.sleep(1);
  closing.request(); // Cmd+Q, then "Keep editing".
  await Bun.sleep(10);
  expect(quits()).toBe(0);
  // One letter typed: its save fails too. Then Cmd+Q again and "Quit without saving".
  closing.request();
  await Bun.sleep(10);
  expect([asked, quits()]).toEqual([["Not saved true", "Not saved true"], 1]);
});
