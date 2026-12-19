import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "../cn.ts";
import { Icon, type IconName } from "../icons.tsx";

const button = cva("btn", {
  variants: { variant: { primary: "pri", outline: "sec", plain: "", danger: "danger" } },
  defaultVariants: { variant: "outline" },
});

export const Button = ({ className, variant, ...props }: ComponentProps<"button"> & VariantProps<typeof button>) => (
  <button type="button" className={cn(button({ variant }), className)} {...props} />
);

/** A button that is only an icon. `label` is its name and its tooltip. */
export const IconButton = ({ icon, label, className, ...props }: ComponentProps<"button"> & { icon: IconName; label: string }) => (
  <button type="button" aria-label={label} title={label} className={cn("ib", className)} {...props}>
    <Icon name={icon} />
  </button>
);
