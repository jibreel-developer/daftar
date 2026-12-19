import { Popover as Radix } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "../cn.ts";
import { notForIme } from "../ime.ts";

export const Popover = Radix.Root;
export const PopoverTrigger = Radix.Trigger;
export const PopoverClose = Radix.Close;
export const PopoverAnchor = Radix.Anchor;

export const PopoverContent = ({ className, ...props }: ComponentProps<typeof Radix.Content>) => (
  <Radix.Portal>
    <Radix.Content onEscapeKeyDown={notForIme} sideOffset={4} collisionPadding={8} align="start" className={cn("pop popover", className)} {...props} />
  </Radix.Portal>
);
