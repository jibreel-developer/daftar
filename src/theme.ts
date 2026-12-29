import type { Accent, Look } from "./api.ts";

/** Today's grey, and the theme of every settings file that has none. At strength 0 the colours wait unused. */
export const PLAIN: Look = { mode: "auto", colours: ["#3e63dd"], strength: 0, grain: 0 };
export const ACCENTS = ["graphite", "indigo", "blue", "purple", "pink", "red", "orange", "green", "teal"] as const;
export const MODES = ["auto", "light", "dark"] as const;
export const HEX = /^#[0-9a-f]{6}$/;

type Rgb = readonly [number, number, number];
type Paint = { rgb: Rgb; alpha: number };
export type Tokens = Record<string, string>;

const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const rgbOf = (hex: string): Rgb => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255) as unknown as Rgb;
const byte = (value: number) => Math.round(clamp(value) * 255);
const hexOf = (rgb: Rgb) => `#${rgb.map((value) => byte(value).toString(16).padStart(2, "0")).join("")}`;
const css = ({ rgb, alpha }: Paint) => `rgb(${rgb.map(byte).join(" ")} / ${Number(alpha.toFixed(4))})`;
const mix = (from: Rgb, to: Rgb, share: number): Rgb => from.map((value, at) => value + (to[at]! - value) * share) as unknown as Rgb;
const grey = (value: number): Rgb => [value, value, value];
const over = (paint: Paint, under: Rgb) => mix(under, paint.rgb, paint.alpha);
const WHITE = grey(1);
const BLACK = grey(0);

/** WCAG's relative luminance, and the contrast of two of them. */
const linear = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const luminance = (rgb: Rgb) => {
  const [r, g, b] = rgb.map(linear) as unknown as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const between = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
export const contrast = (a: string, b: string) => between(luminance(rgbOf(a)), luminance(rgbOf(b)));

/** How strong the noise of grain.png is on the ground. The page has half of it. */
const noiseOf = ({ grain }: Look, dark: boolean) => (grain / 100) * (dark ? 0.08 : 0.14);
/** What a colour looks like under that noise: the average light of its dots, half black and half white, themselves see-through by half. */
const grained = (rgb: Rgb, noise: number): Rgb =>
  noise === 0
    ? rgb
    : (rgb.map((value) => {
        const light = [0, 1].reduce((sum, dot) => sum + linear(value + (dot - value) * noise * 0.5) / 2, 0);
        return light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055;
      }) as unknown as Rgb);

/** The colour itself when it stands out from every surface by `least`, else moved towards `to` just far enough. */
const fit = (rgb: Rgb, surfaces: readonly Rgb[], least: number, to: Rgb) => {
  const under = surfaces.map(luminance);
  for (let share = 0; share < 1; share += 0.04) {
    const next = rgbOf(hexOf(mix(rgb, to, share)));
    const light = luminance(next);
    if (under.every((each) => between(light, each) >= least)) return next;
  }
  return to;
};

/* ---------- hue, saturation, lightness ---------- */

/** All from 0 to 1. */
export type Hsl = { h: number; s: number; l: number };
export const hslOf = (hex: string): Hsl => {
  const [r, g, b] = rgbOf(hex);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const range = max - min;
  if (range === 0) return { h: 0, s: 0, l };
  const turn = max === r ? (g - b) / range : max === g ? (b - r) / range + 2 : (r - g) / range + 4;
  return { h: (turn / 6 + 1) % 1, s: range / (1 - Math.abs(2 * l - 1)), l };
};
export const hexOfHsl = ({ h, s, l }: Hsl) => {
  const part = (n: number) => {
    const k = (n + h * 12) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return hexOf([part(0), part(8), part(4)]);
};

/* ---------- the colour field of the theme panel ---------- */

/** A colour of the field. `lift`: it was a grey when it was moved, see `hexOfStop`. */
export type Stop = Hsl & { lift?: boolean };
const RADIUS = 90;
const turned = (h: number) => ((h % 1) + 1) % 1;
/** Moving a colour keeps its lightness. Only black, white and what is near them show no hue, so what began as a grey
    comes closer to the middle as it gains saturation, and goes back to that very grey without it. */
const lightnessOf = ({ s, l, lift }: Stop) => (lift ? l + (clamp(l, 0.4, 0.86) - l) * Math.min(1, s / 0.35) : l);
export const hexOfStop = (stop: Stop) => hexOfHsl({ ...stop, l: lightnessOf(stop) });
/** From the centre of the field, y downwards. The hues go round against the clock from red on the right, saturation grows outwards. */
export const placeOf = ({ h, s }: Hsl) => ({ x: Math.cos(h * 2 * Math.PI) * s * RADIUS, y: -Math.sin(h * 2 * Math.PI) * s * RADIUS });
/** Moves one colour to a place. The first takes the others along. */
export const moved = (from: readonly Stop[], at: number, x: number, y: number): Stop[] => {
  const old = from[at]!;
  const far = Math.hypot(x, y) / RADIUS;
  const s = far < 0.01 ? 0 : Math.min(1, far);
  const h = s === 0 ? old.h : turned(Math.atan2(-y, x) / (2 * Math.PI)); // The centre has no hue.
  return from.map((stop, each) => {
    if (each === at) return { h, s, l: stop.l, lift: stop.lift || hslOf(hexOfStop(stop)).s === 0 };
    return at === 0 ? { h: turned(stop.h + h - old.h), s: clamp(stop.s + s - old.s), l: lightnessOf(stop) } : stop;
  });
};
/** The same colours as the first one becomes this one. A grey makes all of them that grey. */
export const picked = (from: readonly Stop[], hex: string): Stop[] => {
  const to = hslOf(hex);
  const first = from[0]!;
  if (to.s === 0) return from.map(({ h }) => ({ h, s: 0, l: to.l }));
  return from.map((stop) => ({ h: turned(stop.h + to.h - first.h), s: clamp(stop.s + to.s - first.s), l: to.l }));
};
/** One more colour that goes with the last. */
export const added = (from: readonly Stop[]): Stop[] => {
  const last = from.at(-1)!;
  return [...from, { h: turned(last.h + 0.18), s: Math.max(0.35, last.s), l: clamp(lightnessOf(last), 0.4, 0.86) }];
};

/* ---------- the tokens of a theme ---------- */

/** The greys of index.css that the sums below need. theme.test.ts keeps the two the same. */
export const GREYS = {
  light: { ground: "#d0d0d0", bg: "#ffffff", box: "#f4f4f4", lane: "#efefef", track: "#e6e6e6", thumb: "#ffffff", soft: "#e2e2e2", pop: "#ffffff", text: "#1c1c1c", muted: "#4d4d4d", ctl: "#707070", danger: "#a32f28", fill: "#262626" },
  dark: { ground: "#3a3a3a", bg: "#1a1a1a", box: "#262626", lane: "#282828", track: "#303030", thumb: "#5a5a5a", soft: "#404040", pop: "#2c2c2c", text: "#ededed", muted: "#bcbcbc", ctl: "#969696", danger: "#f4aaa3", fill: "#ededed" },
} as const;
/** Deep enough for white text on them. Graphite is the plain black and white of index.css. */
export const ACCENT_COLOURS: Record<Exclude<Accent, "graphite">, string> = {
  indigo: "#3e63dd",
  blue: "#0b6bd3",
  purple: "#8145b5",
  pink: "#c42d78",
  red: "#cc3339",
  orange: "#bd4b00",
  green: "#23784a",
  teal: "#0b7a70",
};
/** What the Mac's blurred desktop can look like behind the window: measured over black and over white, and a little more. */
const DESKTOP = { light: [grey(0.78), grey(0.96)], dark: [grey(0.15), grey(0.46)] } as const;

const paints = (rgb: Rgb) => (alpha: number): Paint => ({ rgb, alpha });
const black = paints(BLACK);
const white = paints(WHITE);
/** What lies on the ground: see-through, so that it takes the ground's colour. `up` are plates, the rest are states. */
const ON_GROUND = {
  light: { line: black(0.13), line2: black(0.22), hover: black(0.06), press: black(0.1), raise: white(0.7), soft: white(0.4), box: white(0.55), field: white(0.75), select: white(0.6), mark: white(0.5) },
  dark: { line: white(0.13), line2: white(0.23), hover: white(0.08), press: white(0.13), raise: white(0.14), soft: white(0.12), box: black(0.25), field: black(0.4), select: white(0.18), mark: white(0.18) },
} as const;

const TEXT = 4.6; // A little above the 4.5 and 3 that are asked for, as the browser rounds colours again.
const LINE = 3.1;
const STEPS = 16;
/** The colours a gradient passes through. */
const along = (stops: readonly Rgb[]) =>
  stops.length === 1
    ? [stops[0]!]
    : Array.from({ length: STEPS + 1 }, (_, step) => {
        const at = (step / STEPS) * (stops.length - 1);
        const from = Math.min(Math.floor(at), stops.length - 2);
        return mix(stops[from]!, stops[from + 1]!, at - from);
      });
const gradient = (stops: readonly Paint[]) => `linear-gradient(to bottom right, ${(stops.length === 1 ? [stops[0]!, stops[0]!] : stops).map(css).join(", ")})`;

/** The main button: its colour, the one under the pointer, and the text on both. `veils` are what lies over all of it. */
const fills = (colour: Rgb, surfaces: readonly Rgb[], to: Rgb, prefix: string, veils: readonly ((rgb: Rgb) => Rgb)[] = [(rgb) => rgb]): Tokens => {
  let fill = fit(colour, surfaces, LINE, to);
  const reads = (ink: Rgb) => veils.every((veil) => between(luminance(veil(ink)), luminance(veil(fill))) >= TEXT);
  let ink = [WHITE, rgbOf("#1a1a1a"), BLACK].find(reads);
  if (!ink) {
    ink = to === BLACK ? WHITE : BLACK; // Then the button gives in, further away from what it lies on.
    for (let share = 0; share < 1 && !reads(ink); share += 0.04) fill = mix(fill, to, 0.04);
  }
  return {
    [`--${prefix}fill`]: hexOf(fill),
    [`--${prefix}fill2`]: hexOf(mix(fill, ink === WHITE ? BLACK : WHITE, 0.16)),
    [`--${prefix}on-fill`]: hexOf(ink),
  };
};

/** Under the sidebar and the side panel. `glass`: the desktop shows through the window. */
const groundTokens = (look: Look, accent: Accent, dark: boolean, glass: boolean) => {
  const mode = dark ? "dark" : "light";
  const strength = look.strength / 100;
  // From 0 to 10 the grey gives way to the theme, so that the slider has no jump at its start.
  const start = clamp(strength / 0.1);
  const base = paints(grey(dark ? 0.13 : 0.965))(0.92 * strength);
  const tint = (0.25 + 0.55 * strength) * (dark ? 0.8 : 1) * start;
  const plain = rgbOf(GREYS[mode].ground);
  const noise = noiseOf(look, dark);
  const given = strength === 0 ? [plain] : look.colours.map(rgbOf);
  const surfaces = (seen: readonly Rgb[], tone: "light" | "dark") => {
    const { hover, press, raise, soft, box, field, select, mark } = ON_GROUND[tone];
    return seen.flatMap((each) => [each, ...[hover, press, raise, soft, box, field, select, mark].map((paint) => over(paint, each))]);
  };

  const NEEDED = 5.2;
  /** The ground with this much grey under the theme: where some is missing, the desktop shows. */
  const grounded = (solid: number) => {
    const under = solid === 1 ? [plain] : [plain, ...DESKTOP[mode].map((each) => mix(each, plain, solid))];
    /** Every colour the ground can have somewhere. */
    const ground = (stops: readonly Rgb[]) => under.flatMap((each) => along(stops).map((stop) => grained(over({ rgb: stop, alpha: tint }, over(base, each)), noise)));
    const worst = (stops: readonly Rgb[], tone: "light" | "dark") => {
      const ink = luminance(tone === "light" ? BLACK : WHITE);
      return Math.min(...surfaces(ground(stops), tone).map((each) => between(luminance(each), ink)));
    };
    /** The colours, moved as little as it takes for the text of this tone to be read everywhere. */
    const eased = (from: readonly Rgb[], tone: "light" | "dark") => {
      let now = from;
      for (let share = 0.05; share <= 1.001 && worst(now, tone) < NEEDED; share += 0.05) now = from.map((stop) => mix(stop, tone === "light" ? WHITE : BLACK, share));
      return now;
    };
    const as = (tone: "light" | "dark") => {
      const stops = eased(given.flatMap((stop) => eased([stop], tone)), tone); // Again for all: between two stops a gradient can be darker than both.
      return { solid, tone, stops, seen: ground(stops), reads: worst(stops, tone) >= NEEDED };
    };
    // Dark or light text, whichever reads better on these colours, or else the one that can be made to.
    const [better, other] = worst(given, "light") >= worst(given, "dark") ? (["light", "dark"] as const) : (["dark", "light"] as const);
    const first = as(better);
    if (first.reads) return first;
    const second = as(other);
    return second.reads ? second : first;
  };
  // A thin theme leaves the text to the desktop. Then less of it shows.
  let found = grounded(glass ? 1 - start : 1);
  while (!found.reads && found.solid < 1) found = grounded(Math.min(1, found.solid + 0.05));
  const { solid, tone, stops, seen } = found;
  const on = surfaces(seen, tone);
  const ink = tone === "light" ? BLACK : WHITE;
  /** Where the quieter text stands: never on a press, a mark or a selection for long. */
  const quiet = seen.flatMap((each) => [each, ...[ON_GROUND[tone].hover, ON_GROUND[tone].raise, ON_GROUND[tone].soft, ON_GROUND[tone].box].map((paint) => over(paint, each))]);
  const greys = GREYS[tone];
  const tints = ON_GROUND[tone];
  const text = fit(rgbOf(greys.text), on, TEXT, ink);
  const colour = accent === "graphite" ? null : rgbOf(ACCENT_COLOURS[accent]);
  const middle = seen[Math.floor(seen.length / 2)]!;
  /** What is painted over `below`, as one see-through colour per stop. */
  const painted = (below: number) =>
    stops.map((stop): Paint => {
      const layers = [{ rgb: plain, alpha: below }, base, { rgb: stop, alpha: tint }];
      return layers.reduce<Paint>(
        (sum, { rgb, alpha }) => {
          const all = alpha + sum.alpha * (1 - alpha);
          return { rgb: all === 0 ? rgb : mix(sum.rgb, rgb, alpha / all), alpha: all };
        },
        { rgb: plain, alpha: 0 },
      );
    });
  const tokens: Tokens = {
    "--ground": gradient(painted(solid)),
    "--ground-over": gradient(painted(1)),
    "--ground-scheme": tone,
    "--ground-text": hexOf(text),
    "--ground-muted": hexOf(fit(rgbOf(greys.muted), quiet, TEXT, ink)),
    "--ground-accent": hexOf(colour ? fit(colour, on, TEXT, ink) : text),
    "--ground-ctl": hexOf(fit(rgbOf(greys.ctl), on, LINE, ink)),
    "--ground-ring": hexOf(colour ? fit(colour, on, LINE, ink) : text),
    "--ground-danger": hexOf(fit(rgbOf(greys.danger), quiet, TEXT, ink)),
    "--ground-line": css(tints.line),
    "--ground-line2": css(tints.line2),
    "--ground-hover": css(tints.hover),
    "--ground-press": css(tints.press),
    "--ground-soft": css(tints.soft),
    "--ground-select": css(tints.select),
    "--ground-mark": css(tints.mark),
    "--ground-box": css(tints.box),
    "--ground-field": css(tints.field),
    "--ground-pop": hexOf(over(tints.box, middle)), // Not see-through: it hides what it lies on.
    "--raise": css(tints.raise),
    ...fills(colour ?? rgbOf(greys.fill), on, ink, "ground-"),
  };
  return { tokens, surfaces: on, quiet };
};

/** On the page, which has the theme's colours as a light wash over everything but covers, and in menus, which have none. */
const pageTokens = (look: Look, accent: Accent, dark: boolean) => {
  const mode = dark ? "dark" : "light";
  const greys = GREYS[mode];
  const alpha = (look.strength / 100) * (dark ? 0.55 : 0.7) * 0.22;
  const stops = look.colours.map(rgbOf);
  const washes = alpha === 0 ? [{ rgb: WHITE, alpha: 0 }] : along(stops).map((rgb) => ({ rgb, alpha }));
  const noise = noiseOf(look, dark) / 2;
  /** The wash and the noise lie over the text as well as under it. */
  const veils = washes.map((wash) => (rgb: Rgb) => grained(over(wash, rgb), noise));
  const colour = accent === "graphite" ? null : rgbOf(ACCENT_COLOURS[accent]);
  const bg = rgbOf(greys.bg);
  const soft = colour ? mix(bg, colour, dark ? 0.32 : 0.15) : rgbOf(greys.soft);
  const hovered = (rgb: Rgb) => over(dark ? white(0.08) : black(0.06), rgb);
  const plates = [bg, hovered(bg), soft, ...[greys.box, greys.lane, greys.track].map(rgbOf)];
  const pop = rgbOf(greys.pop);
  const ink = dark ? WHITE : BLACK;
  const reads = (rgb: Rgb, least: number, on: readonly Rgb[]) =>
    veils.every((veil) => on.every((plate) => between(luminance(veil(rgb)), luminance(veil(plate))) >= least)) &&
    [pop, hovered(pop), soft].every((plate) => between(luminance(rgb), luminance(plate)) >= least);
  const readable = (rgb: Rgb, least: number, on: readonly Rgb[] = plates) => {
    for (let share = 0; share < 1; share += 0.04) {
      const next = rgbOf(hexOf(mix(rgb, ink, share)));
      if (reads(next, least, on)) return next;
    }
    return ink;
  };
  const tokens: Tokens = {};
  for (const [name, least] of [["text", TEXT], ["muted", TEXT], ["danger", TEXT], ["ctl", LINE]] as const) {
    const next = hexOf(readable(rgbOf(greys[name]), least, name === "text" ? [...plates, rgbOf(greys.thumb)] : plates)); // Only the text stands on the chosen view.
    if (next !== greys[name]) tokens[`--${name}`] = next;
  }
  if (alpha > 0) tokens["--wash"] = gradient(stops.map((rgb) => ({ rgb, alpha })));
  if (colour) {
    Object.assign(tokens, {
      "--accent": hexOf(readable(colour, TEXT)),
      "--ring": hexOf(readable(colour, LINE)),
      "--soft": hexOf(soft),
      "--select": css({ rgb: colour, alpha: dark ? 0.45 : 0.25 }),
      ...fills(readable(colour, LINE), [bg], ink, "", veils),
    });
  }
  return { tokens, washes };
};

/** Light or dark under the sidebar. */
export const isGroundDark = (look: Look, dark: boolean) => (look.mode === "auto" ? dark : look.mode === "dark");
const isPlain = (look: Look, dark: boolean) => look.strength === 0 && look.grain === 0 && isGroundDark(look, dark) === dark;

/**
 * The custom properties that turn the grey of index.css into this theme: none at all for the grey itself.
 * Only checked numbers and colours made here go into them, never text from a settings file.
 */
export const themeTokens = (look: Look, accent: Accent, dark: boolean, glass = false): Tokens => {
  if (isPlain(look, dark) && accent === "graphite") return {};
  const same = look.strength === 0 && isGroundDark(look, dark) === dark;
  const ground = groundTokens(look, accent, isGroundDark(look, dark), glass).tokens;
  // Then the ground keeps its grey. An accent changes what has that colour, and grain asks for clearer text.
  const kept = (name: string) => (accent !== "graphite" && /accent|ring|fill/.test(name)) || (look.grain > 0 && /text|muted|danger|ctl/.test(name));
  if (same) for (const name of Object.keys(ground)) if (!kept(name)) delete ground[name];
  return {
    ...pageTokens(look, accent, dark).tokens,
    ...ground,
    ...(look.grain > 0 && { "--grain": String(Number(noiseOf(look, isGroundDark(look, dark)).toFixed(4))), "--page-grain": String(Number((noiseOf(look, dark) / 2).toFixed(4))) }),
  };
};
/** For the theme panel, which is light or dark with the sidebar but has no wash. */
export const panelTokens = (accent: Accent, dark: boolean): Tokens => pageTokens(PLAIN, accent, dark).tokens;

/** For the tests: what the text of a theme stands on. */
export const surfacesOf = (look: Look, accent: Accent, dark: boolean, glass = false) => {
  const { surfaces, quiet } = groundTokens(look, accent, isGroundDark(look, dark), glass);
  return { ground: surfaces.map(hexOf), quiet: quiet.map(hexOf), page: pageTokens(look, accent, dark) };
};
