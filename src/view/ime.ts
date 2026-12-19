/** True for keys that belong to an input method. WebKit ends the composition before the key arrives, and marks it 229. */
export const isIme = (event: KeyboardEvent) => event.isComposing || event.keyCode === 229;
/** For Radix: Escape that only closes the input method's list must not close the dialog too. */
export const notForIme = (event: KeyboardEvent) => {
  if (isIme(event)) event.preventDefault();
};
