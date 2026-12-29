import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { Look } from "./api.ts";
import { ACCENTS, contrast, GREYS, hexOfHsl, hexOfStop, hslOf, MODES, moved, PLAIN, placeOf, type Stop, surfacesOf, themeTokens } from "./theme.ts";

const look = (change: Partial<Look>): Look => ({ ...PLAIN, ...change });
const hex = (h: number, s: number, l: number) => hexOfHsl({ h, s, l });
/** `rgb(1 2 3 / 0.4)` over an opaque colour. */
const over = (paint: string, under: string) => {
  const [r, g, b, alpha] = paint.match(/[\d.]+/g)!.map(Number);
  return `#${[r, g, b].map((value, at) => Math.round(value! * alpha! + Number.parseInt(under.slice(1 + at * 2, 3 + at * 2), 16) * (1 - alpha!)).toString(16).padStart(2, "0")).join("")}`;
};

test("the plain grey changes no token, and the sums start from the greys of the stylesheet", () => {
  for (const dark of [false, true]) {
    expect(themeTokens(PLAIN, "graphite", dark)).toEqual({});
    expect(themeTokens(PLAIN, "graphite", dark, true)).toEqual({}); // Nor is it see-through on a Mac.
    expect(themeTokens(look({ mode: dark ? "dark" : "light", colours: ["#ff0000", "#00ff00"] }), "graphite", dark)).toEqual({});
  }
  const css = readFileSync(new URL("./view/index.css", import.meta.url), "utf8");
  const long = (colour: string) => (colour.length === 4 ? colour.replace(/[^#]/g, "$&$&") : colour);
  for (const name of Object.keys(GREYS.light) as (keyof typeof GREYS.light)[]) {
    const [, light, dark] = css.match(new RegExp(`--${name}: light-dark\\((#\\w+), (#\\w+)\\)`))!;
    expect([name, long(light!), long(dark!)]).toEqual([name, GREYS.light[name], GREYS.dark[name]]);
  }
});

test("a colour survives the way to hue, saturation and lightness and back", () => {
  for (const colour of ["#e5484d", "#ffc53d", "#12a594", "#3e63dd", "#d6409f", "#f4c2c2", "#ffffff", "#747474", "#000000"])
    expect(hexOfHsl(hslOf(colour))).toBe(colour);
});

test("the hues of the field go round against the clock from red on the right", () => {
  const side = (hex: string) => {
    const { x, y } = placeOf(hslOf(hex));
    return `${y < -1 ? "upper " : y > 1 ? "lower " : ""}${x < 0 ? "left" : "right"}`;
  };
  expect(["#ff0000", "#00ff00", "#0000ff", "#ff00ff"].map(side)).toEqual(["right", "upper left", "lower left", "lower right"]);
  const [green] = moved([hslOf("#ff0000")], 0, -45, -45 * Math.sqrt(3));
  expect(hexOfStop(green!)).toBe("#00ff00");
});

test("moving a colour of the field keeps its lightness, and a grey can still become colourful", () => {
  const by = (from: Stop[], at: number, dx: number, dy: number) => {
    const { x, y } = placeOf(from[at]!);
    return moved(from, at, x + dx, y + dy);
  };
  for (const hex of ["#000000", "#ffffff", "#2c2c2c", "#747474", "#e4e4e4"]) {
    const right = by([hslOf(hex)], 0, 4, 0);
    expect(hexOfStop(right[0]!)).not.toBe(hex);
    expect(hexOfStop(by(right, 0, -4, 0)[0]!)).toBe(hex);
    const far = hslOf(hexOfStop(by([hslOf(hex)], 0, 60, 0)[0]!));
    expect(far.s).toBeGreaterThan(0.6);
    expect(far.l).toBeWithin(0.39, 0.87);
  }
  // A colour, however pale or deep, and all that the first takes along.
  const set = ["#c9c8f2", "#200000", "#000000", "#ffffff"].map(hslOf);
  const turnedSet = by(set, 0, 30, -20);
  expect(turnedSet.map((stop) => hslOf(hexOfStop(stop)).l.toFixed(2))).toEqual(set.map(({ l }) => l.toFixed(2)));
  expect(moved(set, 1, 20, 20).filter((_, at) => at !== 1)).toEqual(set.filter((_, at) => at !== 1));
  expect(hslOf(hexOfStop(by(turnedSet, 2, 30, 0)[2]!)).s).toBeGreaterThan(0.3); // Black that was taken along is not stuck.
});

test("text, outlines and buttons can be seen with every theme", () => {
  const hues = Array.from({ length: 12 }, (_, at) => at / 12);
  const sets = [
    ...hues.flatMap((h) => [[hex(h, 1, 0.5)], [hex(h, 0.7, 0.6), hex((h + 0.18) % 1, 0.7, 0.6)], [hex(h, 1, 0.5), hex((h + 0.33) % 1, 1, 0.4), hex((h + 0.66) % 1, 0.8, 0.86)]]),
    ...["#ffffff", "#747474", "#000000"].map((grey) => [grey]),
    ["#000000", "#ffffff"],
    ["#ffff00", "#000000", "#0000ff"],
  ];
  let worst = { of: "", by: 9 };
  const check = (of: string, ink: string, under: readonly string[], least: number) => {
    for (const each of under) {
      const by = contrast(ink, each) / least;
      if (by < worst.by) worst = { of: `${of}: ${ink} on ${each}`, by };
    }
  };
  /** The average light of a colour under grain.png, whose dots are black or white and more or less see-through. `above` lies over the grain. */
  const parts = (colour: string) => (colour[0] === "#" ? [1, 3, 5].map((at) => Number.parseInt(colour.slice(at, at + 2), 16)) : colour.match(/[\d.]+/g)!.map(Number));
  const linear = (value: number) => (value <= 10.3 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4);
  const light = (colour: string, grain = 0, above = "rgb(0 0 0 / 0)") => {
    const top = parts(above);
    let sum = 0;
    for (const dot of grain ? [0, 255] : [0])
      for (let level = 0; level < (grain ? 8 : 1); level++) {
        const alpha = (level / 7) * grain;
        const [r, g, b] = parts(colour).map((value, at) => linear((value * (1 - alpha) + dot * alpha) * (1 - top[3]!) + top[at]! * top[3]!));
        sum += 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
      }
    return sum / (grain ? 16 : 1);
  };
  const checkLight = (of: string, ink: number, under: readonly number[], least: number) => {
    for (const each of under) {
      const by = (Math.max(ink, each) + 0.05) / (Math.min(ink, each) + 0.05) / least;
      if (by < worst.by) worst = { of, by };
    }
  };
  /** The colours a gradient of the stylesheet passes through. */
  const passed = (value: string) => {
    const stops = value.match(/rgb\([^)]+\)/g)!.map((stop) => over(stop, "#000000"));
    return stops.flatMap((stop, at) => (at === 0 ? [stop] : [over(`rgb(${[1, 3, 5].map((from) => Number.parseInt(stop.slice(from, from + 2), 16)).join(" ")} / 0.5)`, stops[at - 1]!), stop]));
  };
  /** Two see-through plates as one. */
  const stacked = (below: string, above: string) => {
    const [under, on] = [parts(below), parts(above)];
    const alpha = 1 - (1 - under[3]!) * (1 - on[3]!);
    return `rgb(${[0, 1, 2].map((at) => (on[at]! * on[3]! + under[at]! * under[3]! * (1 - on[3]!)) / alpha).join(" ")} / ${alpha})`;
  };
  const STATES = ["hover", "raise", "soft", "box"];
  let turn = 0;
  for (const colours of sets)
    for (const mode of MODES)
      for (const strength of [0, 1, 5, 15, 50, 75, 100])
        for (const dark of [false, true])
          for (const [glass, grain] of [[false, 0], [true, 0], [turn % 4 < 2, turn % 3 === 0 ? 50 : 100]] as const) {
            const theme = look({ colours, mode, strength, grain });
            const accent = ACCENTS[turn++ % ACCENTS.length]!;
            const tokens = themeTokens(theme, accent, dark, glass);
            const greys = GREYS[dark ? "dark" : "light"];
            const name = JSON.stringify({ colours, mode, strength, grain, dark, glass, accent });
            const { ground, quiet, page } = surfacesOf(theme, accent, dark, glass);
            const noise = Number(tokens["--grain"] ?? 0);
            if (tokens["--ground"]) {
              for (const each of ["text", "accent"]) check(`${name} ground ${each}`, tokens[`--ground-${each}`]!, ground, 4.5);
              for (const each of ["muted", "danger"]) check(`${name} ground ${each}`, tokens[`--ground-${each}`]!, quiet, 4.5);
              for (const each of ["ctl", "ring", "fill"]) check(`${name} ground ${each}`, tokens[`--ground-${each}`]!, ground, 3);
              for (const each of ["fill", "fill2"]) check(`${name} on ground ${each}`, tokens["--ground-on-fill"]!, [tokens[`--ground-${each}`]!], 4.5);
              expect(tokens["--ground-over"]).not.toMatch(/ \/ 0/); // Solid.
              // The same from what the stylesheet gets, not from the sums themselves. The grain lies under the text here.
              const plates = [undefined, ...STATES.map((each) => tokens[each === "raise" ? "--raise" : `--ground-${each}`]!)];
              const seen = passed(tokens["--ground-over"]!).flatMap((stop) => plates.map((plate) => light(stop, noise, plate)));
              for (const each of ["text", "muted", "danger", "accent"]) checkLight(`${name} seen ground ${each}`, light(tokens[`--ground-${each}`]!), seen, 4.5);
              checkLight(`${name} seen ground ctl`, light(tokens["--ground-ctl"]!), seen, 3);
              // The cards of an open row are a box on the ground, and their controls a field on that box.
              const box = tokens["--ground-box"]!;
              const card = passed(tokens["--ground-over"]!).flatMap((stop) => [box, stacked(box, tokens["--ground-field"]!)].map((plate) => light(stop, noise, plate)));
              for (const each of ["text", "muted", "danger", "accent"]) checkLight(`${name} card ${each}`, light(tokens[`--ground-${each}`]!), card, 4.5);
              // The chosen one of Details and History, on a box: a field where the ground is light, else raised.
              if (tokens["--ground-scheme"] === "dark") {
                const chosen = passed(tokens["--ground-over"]!).map((stop) => light(stop, noise, stacked(box, tokens["--raise"]!)));
                checkLight(`${name} chosen tab`, light(tokens["--ground-text"]!), chosen, 4.5);
                checkLight(`${name} chosen tab ring`, light(tokens["--ground-ring"]!), chosen, 3);
              }
              for (const each of ["ctl", "ring", "fill"]) checkLight(`${name} card ${each}`, light(tokens[`--ground-${each}`]!), card, 3);
            } else for (const each of ["text", "muted"] as const) checkLight(`${name} grey ground ${each}`, light(tokens[`--ground-${each}`] ?? greys[each]), [light(greys.ground, noise), light(greys.ground, noise, dark ? "rgb(255 255 255 / 0.08)" : "rgb(0 0 0 / 0.06)")], 4.5);
            // The page: the wash and half the grain lie over the text and what is under it.
            const on = (token: "text" | "muted" | "danger" | "ctl") => tokens[`--${token}`] ?? greys[token];
            const accentText = tokens["--accent"] ?? greys.text;
            const css = (rgb: readonly number[], alpha: number) => `rgb(${rgb.map((value) => Math.round(value * 255)).join(" ")} / ${alpha})`;
            // Where the ground keeps its grey, the cards on it have the page's box and field.
            if (!tokens["--ground"]) {
              const card = [light(greys.box), light(greys.bg)];
              for (const each of ["text", "muted", "danger"] as const) checkLight(`${name} grey card ${each}`, light(tokens[`--ground-${each}`] ?? on(each)), card, 4.5);
              checkLight(`${name} grey card accent`, light(tokens["--ground-accent"] ?? accentText), card, 4.5);
              checkLight(`${name} grey card ctl`, light(tokens["--ground-ctl"] ?? on("ctl")), card, 3);
            }
            const plates = [greys.bg, over(dark ? "rgb(255 255 255 / 0.08)" : "rgb(0 0 0 / 0.06)", greys.bg), tokens["--soft"] ?? greys.soft, greys.box, greys.lane, greys.track];
            const pageNoise = Number(tokens["--page-grain"] ?? 0);
            for (const wash of page.washes.filter((_, at) => at % 4 === 0)) {
              const washed = (colour: string) => light(over(css(wash.rgb, wash.alpha), colour), pageNoise);
              const under = plates.map(washed);
              for (const each of ["text", "muted", "danger"] as const) checkLight(`${name} page ${each}`, washed(on(each)), under, 4.5);
              checkLight(`${name} chosen view`, washed(on("text")), [washed(greys.thumb)], 4.5);
              checkLight(`${name} page accent`, washed(accentText), under, 4.5);
              checkLight(`${name} page ctl`, washed(on("ctl")), under, 3);
              checkLight(`${name} page ring`, washed(tokens["--ring"] ?? greys.text), under, 3);
              if (tokens["--fill"]) for (const fill of ["--fill", "--fill2"]) checkLight(`${name} on ${fill}`, washed(tokens["--on-fill"]!), [washed(tokens[fill]!)], 4.5);
            }
            check(`${name} menu accent`, accentText, [greys.pop], 4.5);
          }
  if (worst.by < 1) throw new Error(`${worst.of} has only ${(worst.by * 100).toFixed(0)}% of the contrast it needs`);
}, 30_000);

test("only numbers and colours made here reach the stylesheet", () => {
  for (const dark of [false, true])
    for (const [name, value] of Object.entries(themeTokens(look({ colours: ["#e5484d", "#0090ff"], strength: 60, grain: 40 }), "teal", dark, true))) {
      expect(name).toMatch(/^--[a-z0-9-]+$/);
      expect(value).toMatch(/^(#[0-9a-f]{6}|light|dark|0\.\d+|rgb\([\d. /]+\)|linear-gradient\(to bottom right(, rgb\([\d. /]+\)){2,3}\))$/);
    }
});
