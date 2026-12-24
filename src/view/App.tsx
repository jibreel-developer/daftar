import { useEffect, useLayoutEffect, useRef } from "react";
import { LinkPicker } from "./database/Links.tsx";
import { Icon } from "./icons.tsx";
import { isMac } from "./keys.ts";
import { PagePicker } from "./PagePicker.tsx";
import { PageView } from "./PageView.tsx";
import { SearchDialog } from "./SearchDialog.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { changeFolder, focusBehind, set, sendWindowTitle, sidebarShown, toggleSidebar, useStore, pageTitleOf } from "./store.ts";
import { title } from "./Title.tsx";
import { TrashDialog } from "./TrashDialog.tsx";
import { Button } from "./ui/button.tsx";

/** The first stop of the Tab key. Jumps past the sidebar to the page. */
const skipToPage = () => {
  if (document.querySelector("#col .page h1")) title.focus();
  else document.querySelector<HTMLElement>("#col #view button")?.focus();
};

export function App() {
  const ready = useStore((state) => state.ready);
  const folder = useStore((state) => state.folder);
  const { look, theme } = useStore((state) => state.settings);
  const sidebar = useStore(sidebarShown);
  const narrow = useStore((state) => state.narrow);
  const dialog = useStore((state) => state.dialog);
  const pageTitle = useStore(pageTitleOf);
  useEffect(() => {
    document.title = pageTitle ? `${pageTitle} — Daftar` : "Daftar";
    const timer = setTimeout(() => sendWindowTitle(pageTitle), 300); // Not one native call per keystroke; the last title wins.
    return () => clearTimeout(timer);
  }, [pageTitle]);

  useLayoutEffect(() => {
    document.documentElement.dataset.look = look;
    document.documentElement.dataset.theme = theme;
  }, [look, theme]);

  const over = folder !== null && sidebar && narrow;
  const wasOver = useRef(false);
  useLayoutEffect(() => {
    if (over) document.querySelector<HTMLElement>("#side button")?.focus();
    else if (wasOver.current) focusBehind();
    wasOver.current = over;
  }, [over]);

  if (!ready) return null;
  if (!folder) return <Welcome />;
  return (
    <>
      {!over && (
        <button type="button" id="skip" onClick={skipToPage}>
          Skip to page
        </button>
      )}
      {sidebar && <Sidebar key={folder} />}
      {over && <div id="scrim" onClick={() => toggleSidebar(false)} />}
      <PageView inert={over} />
      {dialog === "search" && <SearchDialog />}
      {dialog === "trash" && <TrashDialog />}
      <PagePicker />
      <LinkPicker />
      <Toast />
    </>
  );
}

function Welcome() {
  const notice = useStore((state) => state.notice);
  return (
    <main className="welcome electrobun-webkit-app-region-drag">
      <h1>Daftar</h1>
      <p>Choose a folder to keep your notes in. Everything you write stays there, on this {isMac ? "Mac" : "computer"}.</p>
      {notice && (
        <p role="alert" className="problem">
          {notice}
        </p>
      )}
      <Button variant="primary" className="electrobun-webkit-app-region-no-drag" onClick={() => changeFolder()}>
        <Icon name="folder" />
        Choose folder
      </Button>
    </main>
  );
}

function Toast() {
  const toast = useStore((state) => state.toast);
  return (
    <div role="status" aria-live="polite">
      {toast && <ToastBox key={toast.key} text={toast.text} undo={toast.undo} />}
    </div>
  );
}

function ToastBox({ text, undo }: { text: string; undo: (() => void) | undefined }) {
  let timer: ReturnType<typeof setTimeout>;
  const hide = () => set({ toast: null });
  const go = () => {
    clearTimeout(timer);
    timer = setTimeout(hide, 7000);
  };
  const hold = () => clearTimeout(timer);
  useEffect(() => {
    go();
    return hold;
  }, []);
  return (
    <div id="toast" onMouseEnter={hold} onMouseLeave={go} onFocus={hold} onBlur={go}>
      <span>{text}</span>
      {undo && (
        <button
          type="button"
          onClick={() => {
            hide();
            undo();
          }}
        >
          Undo
        </button>
      )}
    </div>
  );
}
