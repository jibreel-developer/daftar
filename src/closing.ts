/** The UI must save before the app closes. The user is asked when it cannot say how that went. */
export const makeClosing = (host: {
  /** `sure` is false when it is not known whether the changes are saved. */
  ask: (detail: string, sure: boolean) => Promise<boolean>;
  finish: () => void;
  /** How long the UI may take to notice, in ms. It does so before it saves anything. */
  answerIn?: number;
  /** After this many ms, asking to close again brings up the question. */
  patience?: number;
}) => {
  const { ask, finish, answerIn = 5_000, patience = 15_000 } = host;
  let uiReady = false;
  let closing = false;
  let seen = false; // Stays true until the UI reports, even if the user stops the closing.
  let asking: Promise<boolean> | null = null; // One question at a time; later callers share its answer.
  let since = 0;
  let timeout: Timer | undefined;
  let signal = Promise.withResolvers<void>();

  /** True when quitting. A failed dialog means "keep editing", so closing never gets stuck. */
  const askOnce = (detail: string, sure: boolean) =>
    (asking ??= ask(detail, sure)
      .catch(() => false)
      .then((quit) => {
        asking = null;
        if (quit) finish();
        else closing = false;
        return quit;
      }));

  return {
    request: () => {
      if (!uiReady) return finish(); // The editor never loaded, so there is nothing to save.
      if (closing) {
        // Never on its own: saving may be waiting for an open folder dialog.
        if (seen && Date.now() - since >= patience) void askOnce("Daftar is still saving.", false);
        return;
      }
      closing = true;
      since = Date.now();
      if (!seen) timeout = setTimeout(() => void askOnce("The editor is not responding.", false), answerIn);
      signal.resolve();
    },
    /** The UI waits here for the wish to close. */
    requested: () => {
      uiReady = true;
      return signal.promise;
    },
    seen: () => {
      seen = true;
      clearTimeout(timeout);
    },
    /** Returns only if the app stays open. */
    flushed: async (error: string | null) => {
      signal = Promise.withResolvers(); // First, or a late call leaves it resolved and the UI loops.
      seen = false;
      clearTimeout(timeout);
      if (!closing) return;
      if (error === null) finish();
      else if (!(await askOnce(error, true))) return;
      await new Promise(() => {}); // Returning would unlock the editor.
    },
  };
};
