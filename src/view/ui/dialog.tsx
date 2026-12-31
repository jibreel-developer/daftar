import { AlertDialog as Alert } from "@base-ui/react/alert-dialog";
import { Dialog as Base } from "@base-ui/react/dialog";
import { type ComponentProps, useRef } from "react";
import { cn } from "../cn.ts";
import { Button } from "./button.tsx";
import { ifLost, keepTab } from "./focus.ts";

export const Dialog = Base.Root;
export const DialogTitle = Base.Title;
export const DialogClose = Base.Close;

/** Gives the focus back to where it was when a dialog opened. Not Base UI's own way: that would also take it from something that opened in the meantime. */
export const useFocusBack = () => {
  const opener = useRef(document.activeElement as HTMLElement | null);
  // The list of projects closes when it opens a dialog; its button is where the user came from then.
  return ifLost(() => (opener.current?.isConnected ? opener.current : document.getElementById("projects"))?.focus({ preventScroll: true }));
};

export const DialogContent = ({ className, ...props }: Omit<ComponentProps<typeof Base.Popup>, "className"> & { className?: string }) => (
  <Base.Portal>
    <Base.Backdrop className="shade" />
    <Base.Popup className={cn("dialog", className)} finalFocus={useFocusBack()} onKeyDown={keepTab} {...props} />
  </Base.Portal>
);

/** Asks before something that cannot be undone. Cancel has the focus. */
export const Confirm = (props: { title: string; detail: string; action: string; onConfirm: () => void; onClose: () => void }) => (
  <Alert.Root open onOpenChange={(open) => !open && props.onClose()}>
    <Alert.Portal>
      <Alert.Backdrop forceRender className="shade over" />
      <Alert.Popup className="dialog ask" finalFocus={useFocusBack()} onKeyDown={keepTab}>
        <Alert.Title className="ask-title">{props.title}</Alert.Title>
        <Alert.Description>{props.detail}</Alert.Description>
        <div className="flex justify-end gap-2">
          <Alert.Close render={<Button />}>Cancel</Alert.Close>
          <Alert.Close render={<Button variant="danger" />} onClick={props.onConfirm}>
            {props.action}
          </Alert.Close>
        </div>
      </Alert.Popup>
    </Alert.Portal>
  </Alert.Root>
);
