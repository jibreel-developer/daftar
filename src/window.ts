import { dlopen, type Pointer } from "bun:ffi";

/**
 * Stops the window from being made smaller than this. Electrobun has no option for it, so ask
 * AppKit: `[window setValuesForKeysWithDictionary:{minSize}]`, on the main thread, where AppKit
 * must be called. If anything is missing the window just has no minimum.
 */
export const keepAtLeast = (window: Pointer | null, width: number, height: number) => {
  if (!window) return;
  try {
    const { symbols: objc } = dlopen("/usr/lib/libobjc.A.dylib", {
      objc_getClass: { args: ["cstring"], returns: "ptr" },
      sel_registerName: { args: ["cstring"], returns: "ptr" },
    });
    const send = (args: any[]) =>
      dlopen("/usr/lib/libobjc.A.dylib", { objc_msgSend: { args, returns: "ptr" } }).symbols.objc_msgSend as (
        ...args: unknown[]
      ) => Pointer;
    const text = (value: string) => Buffer.from(`${value}\0`);
    const cls = (name: string) => objc.objc_getClass(text(name));
    const sel = (name: string) => objc.sel_registerName(text(name));

    const key = send(["ptr", "ptr", "cstring"])(cls("NSString"), sel("stringWithUTF8String:"), text("minSize"));
    const size = send(["ptr", "ptr", "f64", "f64"])(cls("NSValue"), sel("valueWithSize:"), width, height);
    const values = send(["ptr", "ptr", "ptr", "ptr"])(cls("NSDictionary"), sel("dictionaryWithObject:forKey:"), size, key);
    // Waits for it, so the dictionary is still alive when it is used.
    send(["ptr", "ptr", "ptr", "ptr", "bool"])(
      window,
      sel("performSelectorOnMainThread:withObject:waitUntilDone:"),
      sel("setValuesForKeysWithDictionary:"),
      values,
      true,
    );
  } catch (error) {
    console.error("Cannot set the smallest window size", error);
  }
};
