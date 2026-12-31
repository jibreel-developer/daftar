import { createContext, type FocusEvent, type KeyboardEvent, type RefObject, useContext, useRef } from "react";

/** Keeps Tab inside a popover or a dialog, and selects the text of a field it comes to. */
export const keepTab = (event: KeyboardEvent<HTMLElement>) => {
  if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey) return;
  const box = event.currentTarget;
  const at = document.activeElement;
  if (!box.contains(at)) return; // React passes on events of a menu or a question opened from it.
  const stops = [...box.querySelectorAll<HTMLElement>("a[href], button, input, textarea, [tabindex]")].filter((each) => each.tabIndex >= 0 && !each.matches(":disabled") && each.checkVisibility());
  const [first, last] = [stops[0], stops.at(-1)];
  if (first && (event.shiftKey ? at !== first && at !== box : at !== last)) return;
  event.preventDefault();
  const to = event.shiftKey ? last : first;
  if (to === at) return;
  to?.focus({ preventScroll: true });
  if (to instanceof HTMLInputElement) to.select();
};

/** Sends another key instead, as the library knows only that one. */
export const pressInstead = (event: KeyboardEvent, key: string) => {
  event.preventDefault();
  event.target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
};

/** The open popup's own `close`, from its root to its content. */
export const Closing = createContext<RefObject<{ close: () => void } | null> | null>(null);

/** Base UI leaves a popup open when something like ⌘K search takes the focus. It handles only clicks. */
export const useLeaving = () => {
  const root = useContext(Closing);
  const inside = useRef(false);
  return {
    // React also passes on the focus of a menu or a question opened from the popup.
    onFocus: () => void (inside.current = true),
    onBlur: ({ currentTarget, relatedTarget }: FocusEvent<HTMLElement>) => {
      inside.current = false;
      if (!relatedTarget || relatedTarget.matches(":active")) return;
      setTimeout(() => !inside.current && currentTarget.matches("[data-open]") && root?.current?.close());
    },
  };
};

/** Nothing has the focus. Inside a popup Base UI then gives it to the popup itself. */
export const isLost = () => document.activeElement === document.body || !!document.activeElement?.matches(".pop, .dialog");

/** For `finalFocus`: runs `focus` once the popup has gone, unless something else has the focus. */
export const ifLost = (focus: () => unknown) => () => {
  setTimeout(() => document.activeElement === document.body && focus());
  return false;
};
