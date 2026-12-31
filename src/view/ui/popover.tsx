import { Popover as Base } from "@base-ui/react/popover";
import { type ComponentProps, useRef } from "react";
import { cn } from "../cn.ts";
import { Closing, keepTab, useLeaving } from "./focus.ts";

export const Popover = (props: ComponentProps<typeof Base.Root>) => {
  const root = useRef<Base.Root.Actions>(null);
  return (
    <Closing value={root}>
      <Base.Root actionsRef={root} {...props} />
    </Closing>
  );
};
export const PopoverTrigger = Base.Trigger;
export const PopoverClose = Base.Close;

/** What a click elsewhere hit, or what took the focus. Null when the popover closes for another reason. */
export const wentTo = ({ reason, event }: Base.Root.ChangeEventDetails) => {
  const to = reason === "outside-press" ? event.target : event instanceof FocusEvent ? event.relatedTarget : null;
  return to instanceof Element ? to : null;
};

/** Back to the button, unless a click elsewhere took the focus. Asked while the popover is still there; WebKit has let go of its field by then. */
const focusBack = (closedBy: string) => (closedBy === "keyboard" && document.activeElement === document.body) || !!document.activeElement?.closest(".pop");

type Props = Omit<ComponentProps<typeof Base.Popup>, "className"> &
  Pick<ComponentProps<typeof Base.Positioner>, "anchor" | "side" | "sideOffset" | "align"> & {
    className?: string;
    /** Nothing under it takes a click while it is open. */
    cover?: boolean;
  };

export const PopoverContent = ({ className, anchor, side, sideOffset = 4, align = "start", cover, onKeyDown, ...props }: Props) => {
  const leaving = useLeaving();
  return (
    <Base.Portal>
      {cover && <Base.Backdrop className="fixed inset-0 z-59" />}
      <Base.Positioner
        className="z-60"
        positionMethod="fixed"
        anchor={anchor}
        side={side}
        sideOffset={sideOffset}
        align={align}
        collisionPadding={8}
        collisionAvoidance={{ align: "shift", fallbackAxisSide: "none" }}
      >
        <Base.Popup
          className={cn("pop popover", className)}
          {...(!cover && leaving)}
          finalFocus={focusBack}
          onKeyDown={(event) => {
            onKeyDown?.(event);
            keepTab(event);
          }}
          {...props}
        />
      </Base.Positioner>
    </Base.Portal>
  );
};
