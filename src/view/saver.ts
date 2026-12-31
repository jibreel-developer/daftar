export type SaveStatus = "saved" | "saving" | { error: string };

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Autosave for one page. `flush` gives null once everything typed so far is on disk, else the error. */
export const makeSaver = (save: () => Promise<unknown>, show: (status: SaveStatus) => void, delay = 500) => {
  let dirty = false;
  let failing = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queue = Promise.resolve<string | null>(null); // One save at a time, so an older one never lands last.

  // A failure here must never stop the saving.
  const tell = (status: SaveStatus) => {
    try {
      show(status);
    } catch (error) {
      console.error("Cannot show the save state", error);
    }
  };
  const drain = async () => {
    while (dirty) {
      dirty = false;
      try {
        await save();
      } catch (error) {
        dirty = failing = true;
        tell({ error: messageOf(error) });
        return messageOf(error);
      }
    }
    failing = false;
    tell("saved");
    return null;
  };
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    return (queue = queue.then(drain, drain));
  };
  const edited = () => {
    dirty = true;
    if (!failing) tell("saving"); // While saves fail, the error and its Retry stay on screen.
    timer ??= setTimeout(flush, delay); // Not restarted per key, so nonstop typing still saves.
  };
  return { edited, flush, isDirty: () => dirty };
};
export type Saver = ReturnType<typeof makeSaver>;
