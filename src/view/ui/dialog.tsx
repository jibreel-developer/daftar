import { AlertDialog as Alert, Dialog as Radix } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "../cn.ts";
import { notForIme } from "../ime.ts";
import { Button } from "./button.tsx";

export const Dialog = Radix.Root;
export const DialogTitle = Radix.Title;
export const DialogClose = Radix.Close;

export const DialogContent = ({ className, ...props }: ComponentProps<typeof Radix.Content>) => (
  <Radix.Portal>
    <Radix.Overlay className="shade" />
    <Radix.Content aria-describedby={undefined} onEscapeKeyDown={notForIme} className={cn("dialog", className)} {...props} />
  </Radix.Portal>
);

/** Asks before something that cannot be undone. Cancel has the focus. */
export const Confirm = (props: { title: string; detail: string; action: string; onConfirm: () => void; onClose: () => void }) => (
  <Alert.Root open onOpenChange={(open) => !open && props.onClose()}>
    <Alert.Portal>
      <Alert.Overlay className="shade over" />
      <Alert.Content className="dialog ask" onEscapeKeyDown={notForIme}>
        <Alert.Title className="ask-title">{props.title}</Alert.Title>
        <Alert.Description>{props.detail}</Alert.Description>
        <div className="flex justify-end gap-2">
          <Alert.Cancel asChild>
            <Button>Cancel</Button>
          </Alert.Cancel>
          <Alert.Action asChild>
            <Button variant="danger" onClick={props.onConfirm}>
              {props.action}
            </Button>
          </Alert.Action>
        </div>
      </Alert.Content>
    </Alert.Portal>
  </Alert.Root>
);
