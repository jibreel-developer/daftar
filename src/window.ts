import { dlopen, type Pointer } from "bun:ffi";
import type { Backdrop } from "./api.ts";

const OBJC = "/usr/lib/libobjc.A.dylib";
/** AppKit calls that Electrobun has no option for, through the Objective-C runtime. */
const objc = () => {
  const { symbols } = dlopen(OBJC, {
    objc_getClass: { args: ["cstring"], returns: "ptr" },
    sel_registerName: { args: ["cstring"], returns: "ptr" },
  });
  const text = (value: string) => Buffer.from(`${value}\0`);
  const cls = (name: string) => symbols.objc_getClass(text(name)) as Pointer | null;
  const sel = (name: string) => symbols.sel_registerName(text(name));
  /** Sends messages whose arguments have these types. */
  const send = (types: any[], returns: any = "ptr") => {
    const { objc_msgSend } = dlopen(OBJC, { objc_msgSend: { args: ["ptr", "ptr", ...types], returns } }).symbols as Record<string, (...args: unknown[]) => any>;
    return (to: Pointer | null, name: string, ...args: unknown[]) => objc_msgSend!(to, sel(name), ...args);
  };
  const string = (value: string) => send(["cstring"])(cls("NSString"), "stringWithUTF8String:", text(value));
  const number = (value: number) => send(["i64"])(cls("NSNumber"), "numberWithInteger:", value);
  /** Sets properties on the main thread, as AppKit needs. Waits, so the dictionary is still alive. */
  const setOnMain = (to: Pointer, values: Record<string, Pointer>) => {
    const all = send([])(cls("NSMutableDictionary"), "dictionary");
    for (const [key, value] of Object.entries(values)) send(["ptr", "ptr"])(all, "setObject:forKey:", value, string(key));
    send(["ptr", "ptr", "bool"])(to, "performSelectorOnMainThread:withObject:waitUntilDone:", sel("setValuesForKeysWithDictionary:"), all, true);
  };
  /** One message on the main thread. Its arguments must be pointers or whole numbers. */
  const onMain = (to: Pointer, name: string, ...args: (Pointer | number | null)[]) => {
    const signature = send(["ptr"])(to, "methodSignatureForSelector:", sel(name));
    const invocation = send(["ptr"])(cls("NSInvocation"), "invocationWithMethodSignature:", signature);
    send(["ptr"])(invocation, "setTarget:", to);
    send(["ptr"])(invocation, "setSelector:", sel(name));
    args.forEach((arg, at) => send(["ptr", "i64"])(invocation, "setArgument:atIndex:", new BigInt64Array([BigInt(arg ?? 0)]), at + 2)); // 0 and 1 are the target and the selector.
    send(["ptr", "ptr", "bool"])(invocation, "performSelectorOnMainThread:withObject:waitUntilDone:", sel("invoke"), null, true);
    if (Number(send([], "u64")(signature, "methodReturnLength")) === 0) return null;
    const result = new BigUint64Array(1);
    send(["ptr"])(invocation, "getReturnValue:", result);
    return Number(result[0]) as Pointer;
  };
  return { cls, send, string, number, setOnMain, onMain };
};

/** If this fails, the window just has no minimum size. */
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
/** Puts the blurred desktop behind the page. When this gives false, the page must stay solid. */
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
        autoresizingMask: number(2 | 16), // Width and height follow the window.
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
