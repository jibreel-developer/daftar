import { Autocomplete as Base } from "@base-ui/react/autocomplete";
import type { ComponentProps, KeyboardEvent, ReactNode } from "react";
import { Icon } from "../icons.tsx";
import { isIme } from "../ime.ts";
import { pressInstead } from "./focus.ts";

/** These keys go through the list too. */
const ALSO: Record<string, string> = { n: "ArrowDown", j: "ArrowDown", p: "ArrowUp", k: "ArrowUp" };

const keys = (event: KeyboardEvent<HTMLInputElement> & { preventBaseUIHandler: () => void }) => {
  if (isIme(event.nativeEvent)) return;
  const instead = event.ctrlKey ? ALSO[event.key] : undefined;
  if (instead) pressInstead(event, instead);
  // Base UI takes Enter only by itself.
  else if (event.key === "Enter" && (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey)) pressInstead(event, "Enter");
  else if (event.key === " ") event.preventBaseUIHandler(); // Always types a space, also as the first letter.
  else if (event.metaKey && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
    event.preventBaseUIHandler(); // It would also go one step.
    const { currentTarget: field } = event;
    const { selectionStart, selectionEnd } = field;
    pressInstead(event, event.key === "ArrowDown" ? "End" : "Home");
    field.setSelectionRange(selectionStart, selectionEnd); // Home and End also move the caret.
  }
};

/** A field with a list that always shows. The caller does the searching: `mode` keeps Base UI from filtering the results again. The first one is chosen until the keys or the mouse choose another. */
export const Command = ({ value, onValueChange, children }: { value: string; onValueChange: (value: string) => void; children: ReactNode }) => (
  <div className="flex min-h-0 flex-col">
    <Base.Root open inline mode="none" autoHighlight="always" keepHighlight value={value} onValueChange={onValueChange}>
      {children}
    </Base.Root>
  </div>
);
export const CommandInput = (props: ComponentProps<typeof Base.Input>) => (
  <div className="sin">
    <Icon name="search" />
    <Base.Input
      onKeyDown={keys}
      onCompositionStart={(event) => event.preventBaseUIHandler()} // It would hold the text back until an input method is done.
      {...props}
    />
  </div>
);
export const CommandList = (props: ComponentProps<typeof Base.List>) => <Base.List className="results" {...props} />;
export const CommandGroup = Base.Group;
export const CommandLabel = (props: ComponentProps<typeof Base.GroupLabel>) => <Base.GroupLabel className="heading" {...props} />;
export const CommandItem = (props: ComponentProps<typeof Base.Item>) => <Base.Item className="rs" {...props} />;
