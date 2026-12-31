import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { type CSSProperties, type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import type { Look } from "../api.ts";
import { ACCENT_COLOURS, ACCENTS, added, hexOfStop, hslOf, MODES, moved, panelTokens, picked, placeOf, type Stop } from "../theme.ts";
import { cn } from "./cn.ts";
import { Icon } from "./icons.tsx";
import { getState, isSidebarDark, keepTheme, set, tryTheme, useStore } from "./store.ts";
import { IconButton } from "./ui/button.tsx";
import { ifLost, pressInstead } from "./ui/focus.ts";
import { Popover, PopoverContent } from "./ui/popover.tsx";

const PALETTES = [
  { name: "Vivid", colours: ["#e5484d", "#f76b15", "#ffc53d", "#46a758", "#12a594", "#0090ff", "#3e63dd", "#8e4ec6", "#d6409f"] },
  { name: "Pastel", colours: ["#f4c2c2", "#f8d5b5", "#f6e7a8", "#c8e6c0", "#b8e3dc", "#bbd8f2", "#c9c8f2", "#dcc6ee", "#f1c4dd"] },
  { name: "Neutral", colours: ["none", "#ffffff", "#e4e4e4", "#c4c4c4", "#9c9c9c", "#747474", "#4e4e4e", "#2c2c2c", "#000000"] },
];
const NAMES = {
  Vivid: ["Red", "Orange", "Yellow", "Green", "Teal", "Blue", "Indigo", "Purple", "Pink"],
  Pastel: ["Pale red", "Pale orange", "Pale yellow", "Pale green", "Pale teal", "Pale blue", "Pale indigo", "Pale purple", "Pale pink"],
  Neutral: ["No color", "White", "Grey 1", "Grey 2", "Grey 3", "Grey 4", "Grey 5", "Grey 6", "Black"],
} as Record<string, string[]>;
const MODE = { auto: { icon: "auto", label: "Auto" }, light: { icon: "sun", label: "Light" }, dark: { icon: "moon", label: "Dark" } } as const;

const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const turned = (h: number) => ((h % 1) + 1) % 1;

/** The panel that edits the open project's colours, beside the sidebar. What it changes shows at once, and is saved when it closes. */
export function ThemePanel() {
  const { look, accent } = useStore((state) => state.theme);
  const sidebarWidth = useStore((state) => state.settings.sidebarWidth);
  const groundDark = useStore(isSidebarDark);
  const name = useStore((state) => state.projects.find((each) => each.folder === state.folder)?.name);
  const opener = useRef(document.activeElement as HTMLElement | null);
  const anchor = useRef<HTMLDivElement>(null);
  // With their hue and saturation, which a grey written as a hex colour has lost.
  const [stops, setStops] = useState<Stop[]>(() => look.colours.map(hslOf));
  const [chosen, setChosen] = useState(0);

  useEffect(
    () => () => {
      if (getState().dialog === "theme") set({ dialog: null }); // The sidebar went, and the panel with it.
      void keepTheme();
    },
    [],
  );

  const change = (next: Partial<Look>) => tryTheme({ look: { ...getState().theme.look, ...next } });
  const recolour = (next: Stop[], strength = look.strength || 50) => {
    setStops(next);
    change({ colours: next.map(hexOfStop), strength });
  };
  const pick = (swatch: string) => {
    if (swatch === "none") change({ strength: 0 });
    else recolour(picked(stops, swatch));
  };
  const add = () => {
    recolour(added(stops));
    setChosen(stops.length);
  };
  const remove = () => {
    recolour(stops.filter((_, at) => at !== chosen), look.strength);
    setChosen(Math.max(0, chosen - 1));
  };

  return (
    <Popover open onOpenChange={() => set({ dialog: null })}>
      {/* Beside the sidebar, or over it as far as a narrow window asks for. */}
      <div ref={anchor} className="fixed top-3" style={{ left: `min(${sidebarWidth}px, calc(100vw - 356px))` }} />
      <PopoverContent
        id="theme"
        anchor={anchor}
        side="right"
        sideOffset={8}
        aria-label={`Theme of ${name}`}
        data-theme={groundDark ? "dark" : "light"}
        style={panelTokens(accent, groundDark) as CSSProperties}
        finalFocus={ifLost(() => opener.current?.focus())}
      >
        <p className="gl cut">Theme of {name}</p>
        <Choices className="modes" label="Sidebar colors" value={look.mode} choose={(mode) => change({ mode: mode as Look["mode"] })}>
          {MODES.map((mode) => (
            <ChoiceButton key={mode} value={mode} label={MODE[mode].label}>
              <Icon name={MODE[mode].icon} />
            </ChoiceButton>
          ))}
        </Choices>
        <div className="colours">
          <Field stops={stops} chosen={chosen} choose={setChosen} move={recolour} />
          <IconButton icon="minus" label="Remove color" disabled={stops.length === 1} onClick={remove} />
          <IconButton icon="plus" label="Add color" disabled={stops.length === 3} onClick={add} />
        </div>
        <Swatches value={look.strength === 0 ? "none" : look.colours[0]!} pick={pick} />
        <div className="amounts">
          <Wave value={look.strength} change={(strength) => change({ strength })} />
          <Dial value={look.grain} change={(grain) => change({ grain })} />
        </div>
        <div className="accents">
          <span id="accent-label">Accent</span>
          <Choices className="swatches" labelledby="accent-label" value={accent} choose={(next) => tryTheme({ accent: next as typeof accent })}>
            {ACCENTS.map((name) => {
              const label = name[0]!.toUpperCase() + name.slice(1);
              return (
                <ChoiceButton key={name} value={name} label={label}>
                  <i style={{ background: name === "graphite" ? "var(--text)" : ACCENT_COLOURS[name] }} />
                </ChoiceButton>
              );
            })}
          </Choices>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** One of several, as a group with one stop of the Tab key: the arrow keys go through it, Space or Enter chooses. */
const Choices = ({ label, labelledby, value, choose, ...props }: { className: string; label?: string; labelledby?: string; value: string; choose: (value: string) => void; children: React.ReactNode }) => (
  <ToggleGroup
    role="radiogroup"
    aria-label={label}
    aria-labelledby={labelledby}
    value={[value]}
    onValueChange={([next]) => next && choose(next)} // Nothing when the chosen one is pressed again: it stays.
    onKeyDown={(event) => {
      const instead = { ArrowDown: "ArrowRight", ArrowUp: "ArrowLeft", PageUp: "Home", PageDown: "End" }[event.key];
      if (instead) pressInstead(event, instead);
    }}
    {...props}
  />
);

const ChoiceButton = ({ value, label, children }: { value: string; label: string; children: React.ReactNode }) => (
  <Toggle
    value={value}
    aria-label={label}
    title={label}
    // One of several, not a button that is on or off. The attribute makes the chosen one the stop of the Tab key.
    render={(props, { pressed }) => <button {...props} role="radio" aria-checked={pressed} aria-pressed={undefined} data-composite-item-active={pressed ? "" : undefined} />}
  >
    {children}
  </Toggle>
);

/* ---------- the colour field ---------- */

/** Around the centre are the hues, away from it the saturation. */
function Field({ stops, chosen, choose, move }: { stops: Stop[]; chosen: number; choose: (at: number) => void; move: (stops: Stop[]) => void }) {
  const field = useRef<HTMLDivElement>(null);
  /** The colours and the pointer's distance from the handle as the drag began. */
  const drag = useRef<{ from: Stop[]; at: number; dx: number; dy: number } | null>(null);
  const place = (event: PointerEvent) => {
    const box = field.current!.getBoundingClientRect();
    return { x: event.clientX - box.left - box.width / 2, y: event.clientY - box.top - box.height / 2 };
  };
  const press = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || drag.current) return;
    event.preventDefault(); // No text selection.
    event.currentTarget.setPointerCapture(event.pointerId);
    const handle = (event.target as HTMLElement).closest<HTMLElement>("[data-at]");
    const at = handle ? Number(handle.dataset.at) : chosen;
    const { x, y } = place(event);
    const was = placeOf(stops[at]!);
    drag.current = { from: stops, at, dx: handle ? was.x - x : 0, dy: handle ? was.y - y : 0 };
    choose(at);
    if (!handle) move(moved(stops, at, x, y));
    field.current!.querySelector<HTMLElement>(`[data-at="${at}"]`)!.focus();
  };
  const pull = (event: PointerEvent) => {
    if (!drag.current) return;
    const { from, at, dx, dy } = drag.current;
    const { x, y } = place(event);
    move(moved(from, at, x + dx, y + dy));
  };
  const step = (event: KeyboardEvent, at: number) => {
    const by = event.shiftKey ? 18 : 4;
    const [dx, dy] = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] }[event.key] ?? [0, 0];
    if (!dx && !dy) return;
    event.preventDefault();
    const { x, y } = placeOf(stops[at]!);
    move(moved(stops, at, x + dx!, y + dy!));
  };
  return (
    <div ref={field} className="field" onPointerDown={press} onPointerMove={pull} onLostPointerCapture={() => void (drag.current = null)}>
      {stops.map((stop, at) => {
        const { x, y } = placeOf(stop);
        const hue = Math.round(stop.h * 360) % 360;
        return (
          <div
            key={at}
            data-at={at}
            className={cn("handle", at === 0 && "first", at === chosen && "on")}
            role="slider"
            tabIndex={0}
            aria-label={stops.length === 1 ? "Color" : `Color ${at + 1} of ${stops.length}`}
            aria-valuemin={0}
            aria-valuemax={360}
            aria-valuenow={hue}
            aria-valuetext={`Hue ${hue}°, saturation ${Math.round(stop.s * 100)}%`}
            style={{ background: hexOfStop(stop), translate: `calc(${x}px - 50%) calc(${y}px - 50%)` }}
            onFocus={() => choose(at)}
            onKeyDown={(event) => step(event, at)}
          />
        );
      })}
    </div>
  );
}

function Swatches({ value, pick }: { value: string; pick: (colour: string) => void }) {
  const [at, setAt] = useState(() => Math.max(0, PALETTES.findIndex(({ colours }) => colours.includes(value))));
  const { name, colours } = PALETTES[at]!;
  const go = (by: number) => setAt((at + by + PALETTES.length) % PALETTES.length);
  return (
    <>
      <div className="palette">
        <IconButton icon="left" label="Previous colors" onClick={() => go(-1)} />
        <Choices key={name} className="swatches" label={`${name} colors`} value={value} choose={pick}>
          {colours.map((colour, each) => (
            <ChoiceButton key={colour} value={colour} label={NAMES[name]![each]!}>
              <i className={cn(colour === "none" && "none")} style={colour === "none" ? undefined : { background: colour }} />
            </ChoiceButton>
          ))}
        </Choices>
        <IconButton icon="right" label="Next colors" onClick={() => go(1)} />
      </div>
      <div className="pages" aria-hidden="true">
        {PALETTES.map((each) => (
          <i key={each.name} className={cn(each.name === name && "on")} />
        ))}
      </div>
    </>
  );
}

/* ---------- strength and grain ---------- */

const LENGTH = 236;
const THUMB = 12; // As wide as in index.css.

/** A slider whose line is a wave that grows with it. */
function Wave({ value, change }: { value: number; change: (value: number) => void }) {
  const height = 1 + (value / 100) * 9;
  const line = Array.from({ length: LENGTH / 2 + 1 }, (_, at) => `${at ? "L" : "M"}${at * 2} ${(18 + Math.sin((at * 2 * Math.PI) / 13) * height).toFixed(2)}`).join("");
  const thumb = THUMB / 2 + (value / 100) * (LENGTH - THUMB);
  return (
    <label className="wave">
      Strength
      <span>
        <svg viewBox={`0 0 ${LENGTH} 36`} aria-hidden="true">
          <path d={line} />
        </svg>
        <svg viewBox={`0 0 ${LENGTH} 36`} aria-hidden="true" className="done" style={{ clipPath: `inset(0 ${LENGTH - thumb}px 0 0)` }}>
          <path d={line} />
        </svg>
        <input type="range" min={0} max={100} value={value} aria-valuetext={`${value}%`} onChange={(event) => change(Number(event.target.value))} />
      </span>
    </label>
  );
}

const DOTS = 24;

/** A dial with a ring of dots, turned by dragging around it or with the arrow keys. */
function Dial({ value, change }: { value: number; change: (value: number) => void }) {
  const [held, setHeld] = useState(false);
  const turn = (event: PointerEvent<HTMLDivElement>, start: boolean) => {
    const box = event.currentTarget.getBoundingClientRect();
    const angle = turned(Math.atan2(event.clientY - box.top - box.height / 2, event.clientX - box.left - box.width / 2) / (2 * Math.PI) + 0.25);
    const next = Math.round(clamp((angle * DOTS) / (DOTS - 1)) * 100);
    if (start || Math.abs(next - value) < 50) return change(next);
    change(value > 50 ? 100 : 0); // Past the top it stops, instead of jumping to the other end.
  };
  const step = (event: KeyboardEvent) => {
    const to = { ArrowUp: value + 1, ArrowRight: value + 1, ArrowDown: value - 1, ArrowLeft: value - 1, PageUp: value + 10, PageDown: value - 10, Home: 0, End: 100 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    change(clamp(to, 0, 100));
  };
  const at = (value / 100) * (DOTS - 1);
  return (
    <div className="grain">
      <span id="grain-label">Grain</span>
      <div
        className="dial"
        role="slider"
        tabIndex={0}
        aria-labelledby="grain-label"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-valuetext={`${value}%`}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          event.currentTarget.focus();
          setHeld(true);
          turn(event, true);
        }}
        onPointerMove={(event) => held && turn(event, false)}
        onLostPointerCapture={() => setHeld(false)}
        onKeyDown={step}
      >
        <svg viewBox="-28 -28 56 56" aria-hidden="true">
          {Array.from({ length: DOTS }, (_, dot) => (
            <circle key={dot} className={cn("f", dot <= at && value > 0 && "on")} r="1.4" cy="-25" transform={`rotate(${(dot * 360) / DOTS})`} />
          ))}
          <circle className="knob" r="17" />
          <path d="M0-13v6" transform={`rotate(${(at * 360) / DOTS})`} />
        </svg>
      </div>
    </div>
  );
}
