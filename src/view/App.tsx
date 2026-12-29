import { useEffect, useLayoutEffect, useRef } from "react";
import { themeTokens } from "../theme.ts";
import { cn } from "./cn.ts";
import { LinkPicker } from "./database/Links.tsx";
import { Icon } from "./icons.tsx";
import { isMac } from "./keys.ts";
import { PagePicker } from "./PagePicker.tsx";
import { PageView } from "./PageView.tsx";
import { SearchDialog } from "./SearchDialog.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { changeFolder, focusBehind, isDark, isSidebarDark, set, sendWindowTitle, showBackdrop, sidebarShown, toggleSidebar, useStore, pageTitleOf } from "./store.ts";
import { ThemePanel } from "./ThemePanel.tsx";
import { title } from "./Title.tsx";
import { TrashDialog } from "./TrashDialog.tsx";
import { Button } from "./ui/button.tsx";

/** The first stop of the Tab key. Jumps past the sidebar to the page. */
const skipToPage = () => {
  const history = document.querySelector<HTMLElement>("#col #tab-history[aria-selected=true]");
  if (history) history.focus(); // The title of a row is hidden then.
  else if (document.querySelector("#col .page h1")) title.focus();
  else document.querySelector<HTMLElement>("#col #view button")?.focus();
};

export function App() {
  const ready = useStore((state) => state.ready);
  const folder = useStore((state) => state.folder);
  const sidebar = useStore(sidebarShown);
  const narrow = useStore((state) => state.narrow);
  const dialog = useStore((state) => state.dialog);
  const pageTitle = useStore(pageTitleOf);
  useEffect(() => {
    document.title = pageTitle ? `${pageTitle} — Daftar` : "Daftar";
    const timer = setTimeout(() => sendWindowTitle(pageTitle), 300); // Not one native call per keystroke; the last title wins.
    return () => clearTimeout(timer);
  }, [pageTitle]);

  useTheme();

  const over = folder !== null && sidebar && narrow;
  const wasOver = useRef(false);
  useLayoutEffect(() => {
    if (over) document.querySelector<HTMLElement>("#side button")?.focus();
    else if (wasOver.current) focusBehind();
    wasOver.current = over;
  }, [over]);

  if (!ready) return null;
  const edge = <div id="edge" className="electrobun-webkit-app-region-drag" />;
  if (!folder)
    return (
      <>
        {edge}
        <Welcome />
      </>
    );
  return (
    <>
      {edge}
      {!over && (
        <button type="button" id="skip" onClick={skipToPage}>
          Skip to page
        </button>
      )}
      {sidebar && <Sidebar key={folder} />}
      {over && <div id="scrim" className={cn(dialog === "theme" && "clear")} onClick={() => toggleSidebar(false)} />}
      <PageView inert={over} />
      {dialog === "search" && <SearchDialog />}
      {dialog === "trash" && <TrashDialog />}
      {dialog === "theme" && sidebar && <ThemePanel />}
      <PagePicker />
      <LinkPicker />
      <Toast />
    </>
  );
}

/** Gives the page the custom properties of the chosen theme. */
function useTheme() {
  const { look, accent, theme } = useStore((state) => state.settings);
  const glass = useStore((state) => state.glass);
  const dark = useStore(isDark);
  const groundDark = useStore(isSidebarDark);
  useLayoutEffect(() => void (document.documentElement.dataset.theme = theme), [theme]);
  useLayoutEffect(() => {
    const { style } = document.documentElement;
    const tokens = Object.entries(themeTokens(look, accent, dark, glass));
    for (const [name, value] of tokens) style.setProperty(name, value);
    return () => tokens.forEach(([name]) => style.removeProperty(name));
  }, [look, accent, dark, glass]);

  const backdrop = look.strength === 0 ? "none" : groundDark ? "dark" : "light";
  const asked = useRef<typeof backdrop>("none");
  useEffect(() => {
    if (asked.current === backdrop) return;
    asked.current = backdrop;
    void showBackdrop(backdrop);
  }, [backdrop]);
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
