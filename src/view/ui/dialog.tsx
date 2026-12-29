import { AlertDialog as Alert, Dialog as Radix } from "radix-ui";
import { type ComponentProps, useRef } from "react";
import { cn } from "../cn.ts";
import { notForIme } from "../ime.ts";
import { Button } from "./button.tsx";

export const Dialog = Radix.Root;
export const DialogTitle = Radix.Title;
export const DialogClose = Radix.Close;

/** Gives the focus back to where it was when a dialog opened. Radix does so only for its own Trigger, which none here has. */
const useFocusBack = (own?: (event: Event) => void) => {
  const opener = useRef(document.activeElement as HTMLElement | null);
  return (event: Event) => {
    own?.(event);
    if (event.defaultPrevented) return;
    event.preventDefault();
    if (document.activeElement !== document.body) return; // Something that opened has it.
    // The list of projects closes when it opens a dialog; its button is where the user came from then.
    (opener.current?.isConnected ? opener.current : document.getElementById("projects"))?.focus({ preventScroll: true });
  };
};

export const DialogContent = ({ className, onCloseAutoFocus, ...props }: ComponentProps<typeof Radix.Content>) => (
  <Radix.Portal>
    <Radix.Overlay className="shade" />
    <Radix.Content aria-describedby={undefined} onEscapeKeyDown={notForIme} className={cn("dialog", className)} onCloseAutoFocus={useFocusBack(onCloseAutoFocus)} {...props} />
  </Radix.Portal>
);

/** Asks before something that cannot be undone. Cancel has the focus. */
export const Confirm = (props: { title: string; detail: string; action: string; onConfirm: () => void; onClose: () => void }) => (
  <Alert.Root open onOpenChange={(open) => !open && props.onClose()}>
    <Alert.Portal>
      <Alert.Overlay className="shade over" />
      <Alert.Content className="dialog ask" onEscapeKeyDown={notForIme} onCloseAutoFocus={useFocusBack()}>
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
