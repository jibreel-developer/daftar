import { ContextMenu as Context } from "@base-ui/react/context-menu";
import { Menu } from "@base-ui/react/menu";
import { type ComponentProps, type KeyboardEvent, type ReactNode, useRef } from "react";
import { cn } from "../cn.ts";
import { Icon, type IconName } from "../icons.tsx";
import { Closing, useLeaving } from "./focus.ts";

/** Back to the button, unless a click elsewhere took the focus. Asked while the menu is still there. */
export const focusBack = () => !!document.activeElement?.closest("[role=menu]");

/** For an item that leads somewhere: `then.current` runs once the menu has closed, instead of giving the focus back to its button. */
export const useAfterMenu = () => {
  const then = useRef<(() => void) | null>(null);
  const finalFocus = () => {
    const run = then.current;
    then.current = null;
    if (!run) return focusBack();
    setTimeout(run); // Not while React is still taking the menu away.
    return false;
  };
  return { then, finalFocus };
};

export const DropdownMenu = ({ onOpenChange, ...props }: ComponentProps<typeof Menu.Root>) => {
  const root = useRef<Menu.Root.Actions>(null);
  return (
    <Closing value={root}>
      <Menu.Root
        actionsRef={root}
        modal={false}
        loopFocus={false}
        // A press on the button that is let go elsewhere leaves the menu open.
        onOpenChange={(open, details) => (details.reason === "cancel-open" ? details.cancel() : onOpenChange?.(open, details))}
        {...props}
      />
    </Closing>
  );
};
/** The press opens it, so it must not start a drag of the row or card the button is on as well. */
export const DropdownMenuTrigger = (props: ComponentProps<typeof Menu.Trigger>) => <Menu.Trigger onMouseDown={(event) => event.preventDefault()} {...props} />;
export const DropdownMenuGroup = Menu.Group;
export const DropdownMenuRadioGroup = Menu.RadioGroup;
export const DropdownMenuSub = (props: ComponentProps<typeof Menu.SubmenuRoot>) => <Menu.SubmenuRoot closeParentOnEsc loopFocus={false} {...props} />;

type ContentProps = Omit<ComponentProps<typeof Menu.Popup>, "className"> &
  Pick<ComponentProps<typeof Menu.Positioner>, "anchor" | "side" | "sideOffset" | "align"> & { className?: string };

/** Base UI would also stop at items that are off. */
const keys = (event: KeyboardEvent<HTMLElement> & { preventBaseUIHandler: () => void }) => {
  if (event.metaKey || event.ctrlKey) return event.preventBaseUIHandler(); // A shortcut of the app or the Mac.
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[role^=menuitem]:not([data-disabled])")];
  const at = items.indexOf(document.activeElement as HTMLElement);
  const [first, last] = [items[0], items.at(-1)];
  const goes = { ArrowDown: items[at + 1], ArrowUp: at < 0 ? last : items[at - 1], Home: first, PageUp: first, End: last, PageDown: last, Tab: undefined }; // Tab does nothing in a menu.
  if (!(event.key in goes)) return;
  event.preventDefault();
  event.stopPropagation();
  event.preventBaseUIHandler();
  goes[event.key as keyof typeof goes]?.focus();
};

const Content = ({ className, anchor, side, sideOffset = 4, align = "start", ...props }: ContentProps) => (
  // A context menu lays a sheet over the page. A click beside the menu goes through it, as with every other menu.
  <Menu.Portal className="[&>[data-base-ui-inert]:not([data-side])]:pointer-events-none">
    <Menu.Positioner
      className="z-60"
      positionMethod="fixed"
      anchor={anchor}
      side={side}
      sideOffset={sideOffset}
      align={align}
      collisionPadding={8}
      collisionAvoidance={{ align: "shift", fallbackAxisSide: "none" }}
    >
      <Menu.Popup
        className={cn("pop menu", className)}
        onKeyDown={keys}
        {...props}
      />
    </Menu.Positioner>
  </Menu.Portal>
);
export const DropdownMenuContent = (props: ContentProps) => <Content finalFocus={focusBack} {...useLeaving()} {...props} />;
export const DropdownMenuSubContent = (props: ContentProps) => <Content side="right" {...props} />;

type ItemProps<Part extends React.ElementType> = ComponentProps<Part> & { icon?: IconName; children: ReactNode };

/** For an item that is off, which typing does not find either. Base UI's own `disabled` swallows every key while the pointer is on the item, ⌘Q and ⌘K too. */
const OFF = { "aria-disabled": true, "data-disabled": "", label: "", onClick: (event: { preventBaseUIHandler: () => void }) => event.preventBaseUIHandler() };

export const DropdownMenuItem = ({ icon, danger, disabled, children, ...props }: ItemProps<typeof Menu.Item> & { danger?: boolean }) => (
  <Menu.Item className={cn("mi", danger && "bad")} {...props} {...(disabled && OFF)}>
    {icon && <Icon name={icon} />}
    <span className="cut">{children}</span>
  </Menu.Item>
);

export const DropdownMenuRadioItem = ({ icon, swatch, disabled, children, ...props }: ItemProps<typeof Menu.RadioItem> & { swatch?: string }) => (
  <Menu.RadioItem closeOnClick className="mi" {...props} {...(disabled && OFF)}>
    {icon && <Icon name={icon} />}
    {swatch && <i className="sw" style={{ background: swatch }} />}
    <span className="cut">{children}</span>
    <Menu.RadioItemIndicator className="ck">
      <Icon name="tick" />
    </Menu.RadioItemIndicator>
  </Menu.RadioItem>
);

/** The menu stays open for more ticks. */
export const DropdownMenuCheckboxItem = ({ children, ...props }: ItemProps<typeof Menu.CheckboxItem>) => (
  <Menu.CheckboxItem className="mi" {...props}>
    <span className="cut">{children}</span>
    <Menu.CheckboxItemIndicator className="ck">
      <Icon name="tick" />
    </Menu.CheckboxItemIndicator>
  </Menu.CheckboxItem>
);

/** Goes inside the group that it names. */
export const DropdownMenuLabel = (props: ComponentProps<typeof Menu.GroupLabel>) => <Menu.GroupLabel className="gl" {...props} />;
export const DropdownMenuSeparator = () => <Menu.Separator className="sep" />;

export const DropdownMenuSubTrigger = ({ icon, children, ...props }: ItemProps<typeof Menu.SubmenuTrigger>) => (
  <Menu.SubmenuTrigger className="mi" {...props}>
    {icon && <Icon name={icon} />}
    <span className="cut">{children}</span>
    <Icon name="right" className="ck" />
  </Menu.SubmenuTrigger>
);

/** A submenu with icons to choose from. */
export const IconSubmenu = ({ icon, icons, choose }: { icon: string; icons: Record<string, string>; choose: (icon: string) => void }) => (
  <DropdownMenuSub>
    <DropdownMenuSubTrigger icon="image">Change icon</DropdownMenuSubTrigger>
    <DropdownMenuSubContent>
      <DropdownMenuRadioGroup value={icon} onValueChange={choose}>
        {Object.entries(icons).map(([each, label]) => (
          <DropdownMenuRadioItem key={each} value={each} icon={each as IconName}>
            {label}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </DropdownMenuSubContent>
  </DropdownMenuSub>
);

/** Opens where the right mouse button is pressed. Its items are those of the other menus. */
export const ContextMenu = (props: ComponentProps<typeof Context.Root>) => {
  const root = useRef<Context.Root.Actions>(null);
  return (
    <Closing value={root}>
      <Context.Root actionsRef={root} loopFocus={false} {...props} />
    </Closing>
  );
};
export const ContextMenuTrigger = Context.Trigger;
export const ContextMenuContent = (props: ContentProps) => <DropdownMenuContent side="right" sideOffset={2} {...props} />;
