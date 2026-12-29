import { ContextMenu as Context, DropdownMenu as Menu } from "radix-ui";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "../cn.ts";
import { Icon, type IconName } from "../icons.tsx";

export const DropdownMenu = (props: ComponentProps<typeof Menu.Root>) => <Menu.Root modal={false} {...props} />;
export const DropdownMenuTrigger = Menu.Trigger;
export const DropdownMenuGroup = Menu.Group;
export const DropdownMenuRadioGroup = Menu.RadioGroup;
export const DropdownMenuSub = Menu.Sub;

export const DropdownMenuContent = ({ className, ...props }: ComponentProps<typeof Menu.Content>) => (
  <Menu.Portal>
    <Menu.Content sideOffset={4} collisionPadding={8} align="start" className={cn("pop menu", className)} {...props} />
  </Menu.Portal>
);

type ItemProps = { icon?: IconName; children: ReactNode };

export const DropdownMenuItem = ({
  icon,
  danger,
  children,
  className,
  ...props
}: ItemProps & ComponentProps<typeof Menu.Item> & { danger?: boolean }) => (
  <Menu.Item className={cn("mi", danger && "bad", className)} {...props}>
    {icon && <Icon name={icon} />}
    <span className="cut">{children}</span>
  </Menu.Item>
);

export const DropdownMenuRadioItem = ({ icon, swatch, children, ...props }: ItemProps & ComponentProps<typeof Menu.RadioItem> & { swatch?: string }) => (
  <Menu.RadioItem className="mi" {...props}>
    {icon && <Icon name={icon} />}
    {swatch && <i className="sw" style={{ background: swatch }} />}
    <span className="cut">{children}</span>
    <Menu.ItemIndicator className="ck">
      <Icon name="tick" />
    </Menu.ItemIndicator>
  </Menu.RadioItem>
);

export const DropdownMenuCheckboxItem = ({ children, ...props }: ItemProps & ComponentProps<typeof Menu.CheckboxItem>) => (
  <Menu.CheckboxItem className="mi" {...props}>
    <span className="cut">{children}</span>
    <Menu.ItemIndicator className="ck">
      <Icon name="tick" />
    </Menu.ItemIndicator>
  </Menu.CheckboxItem>
);

export const DropdownMenuLabel = (props: ComponentProps<typeof Menu.Label>) => <Menu.Label className="gl" {...props} />;
export const DropdownMenuSeparator = () => <Menu.Separator className="sep" />;

export const DropdownMenuSubTrigger = ({ icon, children, ...props }: ItemProps & ComponentProps<typeof Menu.SubTrigger>) => (
  <Menu.SubTrigger className="mi" {...props}>
    {icon && <Icon name={icon} />}
    <span className="cut">{children}</span>
    <Icon name="right" className="ck" />
  </Menu.SubTrigger>
);
export const DropdownMenuSubContent = (props: ComponentProps<typeof Menu.SubContent>) => (
  <Menu.Portal>
    <Menu.SubContent sideOffset={4} collisionPadding={8} className="pop menu" {...props} />
  </Menu.Portal>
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

/** Opens where the right mouse button is pressed. */
export const ContextMenu = (props: ComponentProps<typeof Context.Root>) => <Context.Root modal={false} {...props} />;
export const ContextMenuTrigger = Context.Trigger;
export const ContextMenuContent = (props: ComponentProps<typeof Context.Content>) => (
  <Context.Portal>
    <Context.Content collisionPadding={8} className="pop menu" {...props} />
  </Context.Portal>
);
export const ContextMenuItem = ({ icon, children, ...props }: ItemProps & ComponentProps<typeof Context.Item>) => (
  <Context.Item className="mi" {...props}>
    {icon && <Icon name={icon} />}
    <span className="cut">{children}</span>
  </Context.Item>
);
