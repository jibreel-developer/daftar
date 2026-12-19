/**
 * Closing the app: the UI must save first, so a wish to close is passed on to it and the app only
 * finishes once the UI says how that went. The user is asked when it cannot say.
 */
export const makeClosing = (host: {
  /** Asks whether to quit anyway. `sure` is false when it is not known whether the changes are saved. */
  ask: (detail: string, sure: boolean) => Promise<boolean>;
  finish: () => void;
  /** How long the UI may take to notice the wish. It does so before it saves anything. */
  answerIn?: number;
  /** After this long, asking to close again means the user is tired of waiting. */
  patience?: number;
}) => {
  const { ask, finish, answerIn = 5_000, patience = 15_000 } = host;
  let uiReady = false;
  let closing = false;
  let seen = false; // The UI is busy saving. Stays true until it reports, even if the user stops the closing.
  let asking: Promise<boolean> | null = null; // Only one question at a time. Whoever asks next shares its answer.
  let since = 0;
  let timeout: Timer | undefined;
  let signal = Promise.withResolvers<void>();

  /** True once the app is finishing. A dialog that fails counts as "keep editing", so closing never gets stuck. */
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
    /** The user wants to close. */
    request: () => {
      if (!uiReady) return finish(); // The editor never loaded, so there is nothing to save.
      if (closing) {
        // Not by itself after a while: saving may be waiting for a folder dialog that is still open.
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
    /** The UI has saved, or could not. Returns only if the app stays open. */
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
