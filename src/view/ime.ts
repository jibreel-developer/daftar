/** WebKit ends the composition before the key arrives, and marks that key 229. */
export const isIme = (event: KeyboardEvent) => event.isComposing || event.keyCode === 229;
