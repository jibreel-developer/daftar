import { Command as Cmdk } from "cmdk";
import type { ComponentProps } from "react";
import { Icon } from "../icons.tsx";

/** The engine does the searching, so cmdk must not filter or sort the results again. */
export const Command = (props: ComponentProps<typeof Cmdk>) => (
  <Cmdk shouldFilter={false} loop className="flex min-h-0 flex-col" {...props} />
);
export const CommandInput = (props: ComponentProps<typeof Cmdk.Input>) => (
  <div className="sin">
    <Icon name="search" />
    <Cmdk.Input spellCheck={false} {...props} />
  </div>
);
export const CommandList = (props: ComponentProps<typeof Cmdk.List>) => <Cmdk.List className="results" {...props} />;
export const CommandEmpty = (props: ComponentProps<typeof Cmdk.Empty>) => <Cmdk.Empty className="nil" {...props} />;
export const CommandGroup = (props: ComponentProps<typeof Cmdk.Group>) => <Cmdk.Group className="group" {...props} />;
export const CommandItem = (props: ComponentProps<typeof Cmdk.Item>) => <Cmdk.Item className="rs" {...props} />;
