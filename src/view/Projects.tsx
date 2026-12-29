import { type FormEvent, type KeyboardEvent, useId, useRef, useState } from "react";
import type { Project } from "../api.ts";
import { PAGE_ICONS } from "../pages.ts";
import { foldQuery, looks } from "../text.ts";
import { cn } from "./cn.ts";
import { isIme } from "./ime.ts";
import { Icon } from "./icons.tsx";
import { shown } from "./keys.ts";
import { messageOf } from "./saver.ts";
import { changeFolder, createProject, goToProject, pickProjectParent, removeProject, set, switchProject, updateProject, useStore } from "./store.ts";
import { Button, IconButton } from "./ui/button.tsx";
import { Confirm, Dialog, DialogClose, DialogContent, DialogTitle } from "./ui/dialog.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, IconSubmenu } from "./ui/menu.tsx";
import { Popover, PopoverAnchor, PopoverContent } from "./ui/popover.tsx";

/** Two projects may have the same name. Then their folders tell them apart. */
export const hasTwin = (projects: readonly Project[], project: Project) => projects.some((each) => each !== project && looks(each.name) === looks(project.name));

/** The strip at the foot of the sidebar: all projects, the open one between its neighbours, a new one. */
export function Switcher({ width }: { width: number }) {
  const projects = useStore((state) => state.projects);
  const folder = useStore((state) => state.folder);
  const listed = useStore((state) => state.dialog === "projects");
  // As many as fit between the buttons, with the open one in the middle where it can be. The sizes are in index.css.
  const fit = 1 + Math.floor((width - 124) / 24);
  const at = projects.findIndex((each) => each.folder === folder);
  const from = Math.max(0, Math.min(at - Math.floor(fit / 2), projects.length - fit));
  return (
    <div className="foot">
      <IconButton
        id="projects"
        icon="bullet"
        label="All projects"
        title={`All projects (${shown("⌘P")})`}
        aria-haspopup="dialog"
        aria-expanded={listed}
        onClick={() => set({ dialog: listed ? null : "projects" })}
      />
      <div className="capsule" role="group" aria-label="Projects">
        {projects.slice(from, from + fit).map((project, i) => {
          const named = hasTwin(projects, project) ? `${project.name}, ${project.folder}` : project.name;
          const name = from + i < 9 ? `${named} (${shown(`⌃${from + i + 1}`)})` : named;
          const open = project.folder === folder;
          return (
            <button key={project.folder} type="button" aria-label={name} title={name} aria-current={open || undefined} onClick={() => goToProject(project.folder)}>
              {open && <Icon name={project.icon} />}
            </button>
          );
        })}
      </div>
      <IconButton icon="plus" label="New project" title={`New project (${shown("⇧⌘N")})`} onClick={() => set({ dialog: "new-project" })} />
    </div>
  );
}

/** Brings the open project into a list that is too long to show whole, once the list has its height. */
const openRow = (row: HTMLElement | null) => void requestAnimationFrame(() => row?.scrollIntoView({ block: "nearest" }));

/** Every project, to open, rename, or take off the list. */
export function ProjectList() {
  const projects = useStore((state) => state.projects);
  const folder = useStore((state) => state.folder);
  const [typed, setTyped] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Project | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const opener = useRef(document.activeElement as HTMLElement | null);
  const query = foldQuery(typed.trim());
  const found = projects.filter((each) => foldQuery(each.name).includes(query));

  const open = async (project: Project) => {
    const failed = switchProject(project.folder, "body"); // The open one too: that calls back another one on its way.
    if (project.folder === folder) return set({ dialog: null });
    setProblem(await failed);
    if (document.activeElement === document.body) field.current?.focus(); // Not opened. Saving took the focus from the field.
  };
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isIme(event.nativeEvent) || !event.currentTarget.contains(event.target as Node)) return; // React passes on what happens in a row's menu.
    const stops = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-stop]")];
    const now = stops.findIndex((each) => each === event.target || each.closest("li")?.contains(event.target as Node));
    const by = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (by && renaming === null) stops[(Math.max(now, 0) + by + stops.length) % stops.length]!.focus();
    else if (event.key === "Enter" && event.target === field.current) {
      const first = query ? found[0] : projects.find((each) => each.folder === folder);
      if (first) void open(first);
    } else return;
    event.preventDefault();
  };
  const rename = async (project: Project, name: string | null) => {
    setRenaming(null);
    // The row's own button is back only after this.
    setTimeout(() => document.activeElement === document.body && document.querySelector<HTMLElement>(`.projects [data-stop="${CSS.escape(project.folder)}"]`)?.focus());
    if (name !== null && name !== project.name) setProblem(await updateProject(project.folder, { name }));
  };

  return (
    <Popover open onOpenChange={(open) => !open && set({ dialog: null })}>
      {/* Over the button, also when the sidebar is hidden. */}
      <PopoverAnchor className="fixed bottom-11 left-2" />
      <PopoverContent
        side="top"
        className="lkp links projects"
        aria-label="All projects"
        onKeyDown={move}
        onInteractOutside={(event) => (event.target as Element).closest("#projects") && event.preventDefault()} // The button closes it.
        onEscapeKeyDown={(event) => (isIme(event) || renaming !== null) && event.preventDefault()}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (document.activeElement === document.body && opener.current?.isConnected) opener.current.focus({ preventScroll: true });
        }}
      >
        <input ref={field} data-stop="" aria-label="Find a project" placeholder="Find a project" autoComplete="off" spellCheck={false} value={typed} onChange={(event) => setTyped(event.target.value)} />
        <ul role="list">
          {found.map((project, i) => (
            <li key={project.folder}>
              {renaming === project.folder ? (
                <NameField name={project.name} done={(name) => rename(project, name)} />
              ) : (
                <button
                  type="button"
                  ref={project.folder === folder ? openRow : undefined}
                  data-stop={project.folder}
                  className={cn("mi", project.folder === folder && "cur", query !== "" && i === 0 && "on")}
                  title={project.folder}
                  aria-current={project.folder === folder || undefined}
                  onClick={() => open(project)}
                >
                  <Icon name={project.icon} />
                  <span className="min-w-0 flex-1">
                    <span className="cut block">{project.name}</span>
                    {hasTwin(projects, project) && <small>{project.folder}</small>}
                  </span>
                  {!project.found && <small>Not found</small>}
                </button>
              )}
              <ProjectMenu project={project} open={project.folder === folder} rename={() => setRenaming(project.folder)} remove={() => setRemoving(project)} tell={setProblem} />
            </li>
          ))}
        </ul>
        {found.length === 0 && <p className="gl pb-2">{query ? "No projects match." : "No projects yet"}</p>}
        {problem && (
          <p role="alert" className="problem">
            {problem}
          </p>
        )}
        <div className="ends">
          <Button onClick={() => (set({ dialog: null }), changeFolder())}>Open folder…</Button>
          <Button onClick={() => set({ dialog: "new-project" })}>New project</Button>
        </div>
        {removing && (
          <Confirm
            title={`Remove ${removing.name} from the list?`}
            detail={`Its files stay in ${removing.folder}. To see it here again, use “Open folder…”.`}
            action="Remove"
            onConfirm={async () => {
              setProblem(await removeProject(removing.folder));
              field.current?.focus(); // Its row has gone.
            }}
            onClose={() => setRemoving(null)}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

type MenuProps = { project: Project; open: boolean; rename: () => void; remove: () => void; tell: (problem: string | null) => void };
function ProjectMenu({ project, open, rename, remove, tell }: MenuProps) {
  // What to do once the menu has closed, instead of giving the focus back to its button.
  const then = useRef<(() => void) | null>(null);
  const own = useRef<HTMLButtonElement>(null);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton ref={own} icon="dots" label={`Menu for ${project.name}`} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        onCloseAutoFocus={(event) => {
          if (!then.current) return;
          event.preventDefault();
          own.current?.focus(); // Where a question gives it back to.
          then.current();
          then.current = null;
        }}
      >
        <DropdownMenuItem icon="pencil" onSelect={() => void (then.current = rename)}>
          Rename
        </DropdownMenuItem>
        <IconSubmenu icon={project.icon} icons={PAGE_ICONS} choose={async (icon) => tell(await updateProject(project.folder, { icon }))} />
        <DropdownMenuSeparator />
        <DropdownMenuItem icon="x" disabled={open} onSelect={() => void (then.current = remove)}>
          {open ? "Open now, cannot be removed" : "Remove from list…"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Gives the new name when it loses the focus or on Enter, and null on Escape. */
function NameField({ name, done }: { name: string; done: (name: string | null) => void }) {
  const finished = useRef(false);
  const end = (next: string | null) => {
    if (finished.current) return;
    finished.current = true;
    done(next);
  };
  return (
    <input
      autoFocus
      aria-label="Project name"
      defaultValue={name}
      spellCheck={false}
      onFocus={(event) => event.target.select()}
      onBlur={(event) => end(event.target.value.trim())}
      onKeyDown={(event) => {
        if (isIme(event.nativeEvent)) return;
        if (event.key === "Enter") end(event.currentTarget.value.trim());
        else if (event.key === "Escape") end(null);
      }}
    />
  );
}

export function NewProject() {
  const beside = useStore((state) => state.newProjectIn);
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const id = useId();
  const place = picked ?? beside;

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem(await createProject(name, picked));
    setBusy(false);
    field.current?.focus(); // Only still here when it was not made.
  };
  const pick = () =>
    pickProjectParent().then(
      (folder) => folder !== null && setPicked(folder),
      (error) => setProblem(messageOf(error)),
    );
  return (
    <Dialog open onOpenChange={(open) => !open && set({ dialog: null })}>
      <DialogContent className="ask">
        <DialogTitle className="ask-title">New project</DialogTitle>
        <form className="form" onSubmit={create}>
          <label htmlFor={`${id}n`}>Name</label>
          <input ref={field} id={`${id}n`} autoComplete="off" spellCheck={false} value={name} aria-invalid={problem !== null} aria-describedby={problem ? `${id}p` : undefined} onChange={(event) => setName(event.target.value)} />
          <span id={`${id}w`}>Create its folder in</span>
          <div>
            <p>{place ?? "Nothing chosen yet"}</p>
            <Button aria-describedby={`${id}w`} onClick={pick}>
              Choose…
            </Button>
          </div>
          {problem && (
            <p id={`${id}p`} role="alert" className="problem">
              {problem}
            </p>
          )}
          <footer>
            <DialogClose asChild>
              <Button>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" aria-disabled={busy}>
              Create
            </Button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
