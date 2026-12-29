import { dlopen, type Pointer } from "bun:ffi";
import type { Backdrop } from "./api.ts";

const OBJC = "/usr/lib/libobjc.A.dylib";
/** The little of AppKit that Electrobun has no option for, reached through the Objective-C runtime. */
const objc = () => {
  const { symbols } = dlopen(OBJC, {
    objc_getClass: { args: ["cstring"], returns: "ptr" },
    sel_registerName: { args: ["cstring"], returns: "ptr" },
  });
  const text = (value: string) => Buffer.from(`${value}\0`);
  const cls = (name: string) => symbols.objc_getClass(text(name)) as Pointer | null;
  const sel = (name: string) => symbols.sel_registerName(text(name));
  /** A way to send messages whose arguments have these types. */
  const send = (types: any[], returns: any = "ptr") => {
    const { objc_msgSend } = dlopen(OBJC, { objc_msgSend: { args: ["ptr", "ptr", ...types], returns } }).symbols as Record<string, (...args: unknown[]) => any>;
    return (to: Pointer | null, name: string, ...args: unknown[]) => objc_msgSend!(to, sel(name), ...args);
  };
  const string = (value: string) => send(["cstring"])(cls("NSString"), "stringWithUTF8String:", text(value));
  const number = (value: number) => send(["i64"])(cls("NSNumber"), "numberWithInteger:", value);
  /**
   * Sets properties by name on the main thread, where AppKit must be called.
   * Waits for it, so the dictionary is still alive when it is used.
   */
  const setOnMain = (to: Pointer, values: Record<string, Pointer>) => {
    const all = send([])(cls("NSMutableDictionary"), "dictionary");
    for (const [key, value] of Object.entries(values)) send(["ptr", "ptr"])(all, "setObject:forKey:", value, string(key));
    send(["ptr", "ptr", "bool"])(to, "performSelectorOnMainThread:withObject:waitUntilDone:", sel("setValuesForKeysWithDictionary:"), all, true);
  };
  /** One message on the main thread, whose arguments are pointers or whole numbers. Gives back the pointer it returns. */
  const onMain = (to: Pointer, name: string, ...args: (Pointer | number | null)[]) => {
    const signature = send(["ptr"])(to, "methodSignatureForSelector:", sel(name));
    const invocation = send(["ptr"])(cls("NSInvocation"), "invocationWithMethodSignature:", signature);
    send(["ptr"])(invocation, "setTarget:", to);
    send(["ptr"])(invocation, "setSelector:", sel(name));
    args.forEach((arg, at) => send(["ptr", "i64"])(invocation, "setArgument:atIndex:", new BigInt64Array([BigInt(arg ?? 0)]), at + 2)); // The first two are the target and the selector.
    send(["ptr", "ptr", "bool"])(invocation, "performSelectorOnMainThread:withObject:waitUntilDone:", sel("invoke"), null, true);
    if (Number(send([], "u64")(signature, "methodReturnLength")) === 0) return null;
    const result = new BigUint64Array(1);
    send(["ptr"])(invocation, "getReturnValue:", result);
    return Number(result[0]) as Pointer;
  };
  return { cls, send, string, number, setOnMain, onMain };
};

/** Stops the window from being made smaller than this. If anything is missing the window just has no minimum. */
export const keepAtLeast = (window: Pointer | null, width: number, height: number) => {
  if (!window) return;
  try {
    const { cls, send, setOnMain } = objc();
    setOnMain(window, { minSize: send(["f64", "f64"])(cls("NSValue"), "valueWithSize:", width, height) });
  } catch (error) {
    console.error("Cannot set the smallest window size", error);
  }
};

let desktop: Pointer | null = null;
/**
 * Puts the blurred desktop behind the page, which shows it wherever the page itself is see-through: one of AppKit's own
 * views at the back of the window. The window stays an ordinary one, with its buttons, shadow and corners. Made when it
 * is first asked for, so the plain grey never has it. False when it cannot be had: then the page must stay solid.
 */
export const showDesktop = (window: Pointer | null, backdrop: Backdrop): boolean => {
  if (!window) return false;
  try {
    const { cls, send, string, number, setOnMain, onMain } = objc();
    if (!desktop) {
      if (backdrop === "none") return false;
      const content = send([])(window, "contentView");
      const view = onMain(cls("NSVisualEffectView")!, "new");
      if (!content || !view) return false;
      setOnMain(view, {
        frame: send(["ptr"])(content, "valueForKey:", string("bounds")),
        autoresizingMask: number(2 | 16), // As wide and as high as the window.
        material: number(7), // Sidebar.
      });
      onMain(content, "addSubview:positioned:relativeTo:", view, -1, null); // Under the page.
      desktop = view;
    }
    // Like the sidebar's colours, not like the Mac: the text on it counts on that.
    const name = string(backdrop === "dark" ? "NSAppearanceNameDarkAqua" : "NSAppearanceNameAqua");
    setOnMain(desktop, { appearance: send(["ptr"])(cls("NSAppearance"), "appearanceNamed:", name), hidden: number(backdrop === "none" ? 1 : 0) });
    return backdrop !== "none";
  } catch (error) {
    console.error("Cannot show the desktop behind the window", error);
    return false;
  }
};
