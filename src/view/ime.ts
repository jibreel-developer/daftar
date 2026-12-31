/** True for keys that belong to an input method. WebKit ends the composition before the key arrives, and marks it 229. */
export const isIme = (event: KeyboardEvent) => event.isComposing || event.keyCode === 229;
