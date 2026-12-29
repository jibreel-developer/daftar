import { expect, test } from "bun:test";
import type { Column, DatabaseSchema, Page } from "./api.ts";
import { checkOf, exactOf, fromNames, numberText, parse, readNumber, refsOf, type Result, resultOf, toNames, total } from "./formula.ts";
import { columnsOf, linkedRows } from "./links.ts";
import { convert, fits, readSchema, wordsOf, writeProps, writeSchema } from "./pages.ts";
import { propsText } from "./text.ts";

// ── A page list built by hand ────────────────────────────────────────────────
const TODAY = "2026-12-23";
let tick = 0;
const page = (id: string, parent: string | null, more: Partial<Page>): Page => ({
  id,
  parent,
  position: ++tick,
  title: "",
  icon: "doc",
  cover: null,
  favorite: false,
  createdAt: tick,
  updatedAt: tick,
  deletedAt: null,
  kind: "page",
  ...more,
});
const tab = { filter: {}, sort: null, by: null };
const schemaText = (id: string, columns: Column[]) =>
  writeSchema({ columns: [{ id: `${id}.name`, name: "Name", type: "title" }, ...columns], tabs: { table: tab, board: tab, calendar: tab } });
const database = (id: string, title: string, columns: Column[], more: Partial<Page> = {}) => page(id, null, { title, schema: schemaText(id, columns), ...more });
const row = (id: string, parent: string, values: Record<string, unknown> = {}, more: Partial<Page> = {}) =>
  page(id, parent, { title: id, props: writeProps(values), ...more });

const number = (id: string, format?: "rupees", name = id): Column => ({ id, name, type: "number", ...(format && { format }) });
const text = (id: string, name = id): Column => ({ id, name, type: "text" });
const formula = (id: string, stored: string, format?: "plain" | "rupees", name = id): Column => ({ id, name, type: "formula", formula: stored, ...(format && { format }) });
const link = (id: string, target: string, back: string | null, name = id): Column => ({ id, name, type: "relation", target, back });

/** A result as one comparable value: its text, a day, true/false, null when empty, "!…" for an error. */
const shown = (result: Result) => {
  switch (result.kind) {
    case "empty":
      return null;
    case "error":
      return `!${result.message}`;
    case "bool":
      return result.yes;
    case "date":
      return result.day;
    default:
      return result.text;
  }
};
const at = (pages: readonly Page[], rowId: string, column: string, today = TODAY) => resultOf(pages, pages.find((each) => each.id === rowId)!, { id: column }, today);
const see = (pages: readonly Page[], rowId: string, column: string) => shown(at(pages, rowId, column));

const COLUMNS: Column[] = [
  number("a"),
  number("b"),
  number("c"),
  number("r", "rupees"),
  number("days"),
  text("t"),
  text("u"),
  { id: "d", name: "d", type: "date" },
  { id: "e", name: "e", type: "date" },
  { id: "k", name: "k", type: "checkbox" },
  { id: "s", name: "s", type: "select", choices: [{ id: "s1", label: "Doing", colour: "blue" }] },
  { id: "m", name: "m", type: "multi", choices: [{ id: "m1", label: "Red", colour: "red" }] },
];
/** One formula over one row of a database with a column of every kind. */
const one = (stored: string, values: Record<string, unknown> = {}, format?: "plain" | "rupees") => {
  const pages = [database("d", "Things", [...COLUMNS, formula("f", stored, format)]), row("x", "d", values)];
  return see(pages, "x", "f");
};

// ── Money first ──────────────────────────────────────────────────────────────
test("a cleared bill says Paid: 1180.10 − 1180 − 0.10 is exactly 0", () => {
  const pages = [
    database("d", "Bills", [number("amount", "rupees"), number("paid", "rupees"), number("off", "rupees"), formula("balance", "{amount} - {paid} - {off}"), formula("status", 'if({balance} = 0, "Paid", "Due")')]),
    row("x", "d", { amount: 1180.1, paid: 1180, off: 0.1 }),
    row("y", "d", { amount: 1180.1, paid: 1180 }),
  ];
  expect(see(pages, "x", "balance")).toBe("₹0");
  expect(see(pages, "x", "status")).toBe("Paid");
  expect(see(pages, "y", "balance")).toBe("₹0.1");
  expect(see(pages, "y", "status")).toBe("Due");
});

test("100 ÷ 3 × 3 is 100, and a third shows ten decimals", () => {
  expect(one("100 / 3 * 3")).toBe("100");
  expect(one("{a} / 3 * 3", { a: 100 })).toBe("100");
  expect(one("1 / 3")).toBe("0.3333333333");
  expect(one("2 / 3")).toBe("0.6666666667");
  expect(one("0 - 2 / 3")).toBe("-0.6666666667");
});

test("each cell is rounded as it is shown: Rupees to 2 decimals, halves away from zero", () => {
  expect(one("{r}", { r: 1.005 })).toBe("₹1.01");
  expect(one("{r}", { r: 8.075 })).toBe("₹8.08");
  expect(one("{r}", { r: -1.005 })).toBe("−₹1.01");
  expect(one("{r}", { r: 1.004 })).toBe("₹1");
  expect(one("{a}", { a: 1.005 })).toBe("1.005"); // Plain keeps ten.
  expect(one("{a}", { a: 1.005 }, "rupees")).toBe("₹1.01"); // The column's own format decides, when it has one.
  expect(one("{r}", { r: 1.005 }, "plain")).toBe("1.005");
  const result = at([database("d", "", [number("r", "rupees"), formula("f", "{r} * 3")]), row("x", "d", { r: 0.335 })], "x", "f");
  expect(result).toMatchObject({ kind: "number", text: "₹1.01", number: 1.01, exact: { n: 101n, d: 100n } }); // 1.005 → 1.01
});

test("larger than 10,00,000 crore either way is Too large, and only at the end of a cell", () => {
  expect(one("{r}", { r: 12345678901234.56 })).toBe("!Too large");
  expect(one("{r}", { r: -12345678901234.56 })).toBe("!Too large");
  expect(one("{r}", { r: 1e13 })).toBe("₹1,00,00,00,00,00,000");
  expect(one("{r} + 0.01", { r: 1e13 })).toBe("!Too large");
  expect(one("{a} * {a} / {a}", { a: 1e13 })).toBe("10000000000000"); // In between it may be as large as it likes.
  expect(one("{a} / 4", { a: 1e21 })).toBe("!Too large"); // Stored as 1e+21.
  expect(one("{a} * 1000000", { a: 1.5e-7 })).toBe("0.15");
});

test("GST is rounded per row: ten rows of ₹10.03 at 18% total ₹18.10, not 18% of the total", () => {
  const pages = [
    database("c", "Customers", [formula("gst", "sum({customer}.{gst})"), formula("flat", "sum({customer}.{amount}) * 18%"), formula("jobs", "count({customer})")]),
    database("j", "Jobs", [link("customer", "c", "Jobs"), number("amount", "rupees"), formula("gst", "{amount} * 18%")]),
    row("ravi", "c"),
    ...Array.from({ length: 10 }, (_, i) => row(`j${i}`, "j", { customer: ["ravi"], amount: 10.03 })),
  ];
  expect(see(pages, "j0", "gst")).toBe("₹1.81"); // 1.8054
  expect(at(pages, "ravi", "gst")).toMatchObject({ kind: "number", exact: { n: 181n, d: 10n }, number: 18.1, note: null });
  expect(see(pages, "ravi", "flat")).toBe("₹18.05"); // 100.30 × 18% = 18.054
  expect(see(pages, "ravi", "jobs")).toBe("10");
});

test("a percent sign works after any number, and binds tighter than a minus", () => {
  expect(one("{a} * 18%", { a: 1000 })).toBe("180");
  expect(one("{a}%", { a: 50 })).toBe("0.5");
  expect(one("50%%")).toBe("0.005");
  expect(one("-50%")).toBe("-0.5");
  expect(one("(10 + 8)%")).toBe("0.18");
  expect(one("{a}%", {})).toBeNull();
});

test("order of operations", () => {
  expect(one("2 + 3 * 4")).toBe("14");
  expect(one("(2 + 3) * 4")).toBe("20");
  expect(one("2 - 3 - 4")).toBe("-5");
  expect(one("8 / 4 / 2")).toBe("1");
  expect(one("-2 * -3")).toBe("6");
  expect(one("- -2")).toBe("2");
  expect(one("2 - -3")).toBe("5");
  expect(one("1 + 2 & 3")).toBe("33"); // + before &
  expect(one('"a" & "b" = "ab"')).toBe(true); // & before =
  expect(one("2 + 3 = 5")).toBe(true);
  expect(one("  .5+1.25 ")).toBe("1.75");
  expect(one("ROUND(2.5, 0) + Round(1.25, 1)")).toBe("4.3"); // Function names ignore case.
});

test("numbers as text: negatives in rupees read −₹50, a rupee Number shows every decimal typed", () => {
  expect(numberText(-50, { format: "rupees" })).toBe("−₹50");
  expect(numberText(10.005, { format: "rupees" })).toBe("₹10.005");
  expect(numberText(116000.5, { format: "rupees" })).toBe("₹1,16,000.5");
  expect(numberText(1234567, { format: "rupees" })).toBe("₹12,34,567");
  expect(numberText(999, { format: "rupees" })).toBe("₹999");
  expect(numberText(-0.5, { format: "rupees" })).toBe("−₹0.5");
  expect(numberText(0, { format: "rupees" })).toBe("₹0");
  expect(numberText(1234567.125, {})).toBe("1234567.125"); // Plain: no grouping, ten decimals at most, as before.
  expect(numberText(-12.5, { format: "plain" })).toBe("-12.5");
  expect(numberText(0.12345678905, {})).toBe("0.1234567891");
  expect(numberText(1e21, {})).toBe("1000000000000000000000");
  expect(numberText(-0, { format: "rupees" })).toBe("₹0");
  expect(readNumber("−₹50")).toBe(-50);
  expect(readNumber(" ₹1,16,000.50 ")).toBe(116000.5);
  expect(readNumber("")).toBeNull();
  expect(readNumber("twelve")).toBeNaN();
});

test("the footer sum has no floating-point noise", () => {
  expect(0.1 + 0.2).not.toBe(0.3);
  expect(numberText(total([0.1, 0.2, null]), {})).toBe("0.3");
  expect(numberText(total([1180.1, -1180, -0.1]), { format: "rupees" })).toBe("₹0");
  expect(numberText(total(Array.from({ length: 10 }, () => 10.03)), { format: "rupees" })).toBe("₹100.3");
  expect(numberText(total([10.005, 10]), { format: "rupees" })).toBe("₹20.005");
  expect(numberText(total([]), {})).toBe("0");
  expect(numberText(total([exactOf(0.5), 0.25]), {})).toBe("0.75");
});

// ── Empty values ─────────────────────────────────────────────────────────────
test("rule 1: in + − and number comparisons an empty is 0 beside a column with a value, else the step is empty", () => {
  expect(one("{a} - {b}", { a: 1180 })).toBe("1180");
  expect(one("{b} < {a}", { a: 1180 })).toBe(true);
  expect(one("{a} - {b}", { b: 5 })).toBe("-5");
  expect(one("{a} - {b}")).toBeNull();
  expect(one("{a} = {b}")).toBeNull();
  expect(one("{a} + 5")).toBeNull(); // A typed number is not a value.
  expect(one("5 - {a}")).toBeNull();
  expect(one("{a} = 0")).toBeNull();
  expect(one('if({a} - {b} = 0, "Paid", "Due")')).toBeNull(); // A blank row does not say Paid.
  expect(one("{a} + {b} + 5")).toBeNull();
  expect(one("{a} + {b} - {c}", { c: 3 })).toBe("-3");
  // A run of + and − is one step, so the order of its parts never changes the answer.
  expect(one("{a} + 5 + {c}", { c: 3 })).toBe("8");
  expect(one("{a} + 50 - {b}", { b: 100 })).toBe("-50");
  expect(one("{a} - {b} + 50", { b: 100 })).toBe("-50");
  expect(one("50 - {b} + {a}", { b: 100 })).toBe("-50");
  expect(one("5 + {a} + {b}", { b: 2 })).toBe("7");
  expect(one("5 + {a} + {b}")).toBeNull();
  expect(one("5 + ({a} + {b})", { b: 2 })).toBe("7");
  expect(one("({a} + 5) + {c}", { c: 3 })).toBe("3"); // Brackets start their own step, and that one stayed empty.
  expect(one("{a} + 5 > {c}", { c: 3 })).toBe(false); // Comparisons stay per pair: the left run is empty, so 0 beside the column on the right.
  expect(one("{a} + 5 > 3")).toBeNull();
  expect(one("{a} + 5 > {c}", { a: 0, c: 3 })).toBe(true);
  expect(one("{b} * (1 / {c}) + {a}", { c: 0 })).toBe("!Divided by zero"); // Every part is worked out, so an error wins.
  expect(one("({a} + {b}) > {c}", { c: -1 })).toBe(true);
  expect(one("-{a}")).toBeNull();
  expect(one("round({a}, 2)")).toBeNull();
});

test("rule 2: × and ÷ with an empty are empty, checked before dividing by zero", () => {
  expect(one("{a} * {b}", { a: 2 })).toBeNull();
  expect(one("{a} / {b}", { a: 2 })).toBeNull();
  expect(one("{a} / 0")).toBeNull();
  expect(one("{a} * 5 / 0")).toBeNull();
  expect(one("{b} / {a}", { a: 0 })).toBeNull();
  expect(one("{a} / 0", { a: 1 })).toBe("!Divided by zero");
  expect(one("{a} / ({b} - {b})", { a: 1, b: 2 })).toBe("!Divided by zero");
  expect(one("0 / {a}", { a: 4 })).toBe("0");
});

test("rule 3: an empty text is the same as \"\", so text comparisons always answer", () => {
  expect(one('{t} = ""')).toBe(true);
  expect(one("{t} = {u}")).toBe(true);
  expect(one('{t} != "x"')).toBe(true);
  expect(one('{t} < "a"')).toBe(true);
  expect(one('{t} = "A"', { t: "a" })).toBe(false); // Exact, capitals count.
  expect(one("{t} = {u}", { t: "caf\u00e9", u: "cafe\u0301" })).toBe(true); // The same letters, stored two ways.
  expect(one('{t} < "b"', { t: "a" })).toBe(true);
  expect(one('{s} = "Doing"', { s: "s1" })).toBe(true); // A Select reads as its label.
  expect(one("{d.name} & {t}", { t: "!" })).toBe("x!"); // The Name column is the row's title.
  expect(one("{t} & {u}")).toBeNull(); // An empty text result is an empty cell.
});

test("rule 4 and date maths: an empty date gives an empty result, in comparisons too", () => {
  const d = "2026-12-20";
  expect(one("{d} + 30", { d })).toBe("2027-01-19");
  expect(one("30 + {d}", { d })).toBe("2027-01-19");
  expect(one("{d} - 20", { d })).toBe("2026-11-30");
  expect(one("{e} - {d}", { d, e: "2027-01-19" })).toBe("30");
  expect(one("today() - {d}", { d })).toBe("3");
  expect(one("today()")).toBe(TODAY);
  expect(one("{d} < today()", { d })).toBe(true);
  expect(one("{d} = {e}", { d, e: d })).toBe(true);
  expect(one("{d} + 30")).toBeNull();
  expect(one("{d} + {days}", { days: 3 })).toBeNull(); // Rule 4 beats rule 1.
  expect(one("{d} < today()")).toBeNull();
  expect(one("{d} - today()")).toBeNull();
  expect(one("{e} - {d}", { d })).toBeNull();
  expect(one("{d} + {days}", { d })).toBe(d); // An empty count of days beside a filled date column is 0 …
  expect(one("today() + {days}")).toBeNull(); // … and beside today() it is empty.
  expect(one("today() + {days} + 5")).toBeNull();
  expect(one("{d} + {days} + 5", { d })).toBe("2026-12-25");
  expect(one("5 + {days} + {d}", { d })).toBe("2026-12-25");
  expect(one("{d} - today() + {days}", { days: 3 })).toBeNull(); // An empty date empties the whole run, not only its own step.
  expect(one("{days} + ({d} - today())", { days: 3 })).toBe("3"); // In brackets it is its own, empty, step.
  expect(one("{e} - {d} + {days}", { d, e: "2026-12-25" })).toBe("5");
  expect(one("{d} + {days}", { d, days: 0.5 })).toBe("!Not a whole number of days");
  expect(one("{d} + 4000000", { d })).toBe("!Too large");
  expect(one("{d} - 800000", { d })).toBe("!Too large");
  expect(one("{d} + {a}", { d, a: 1e300 })).toBe("!Too large");
  expect(at([database("d", "", [formula("f", "today() + 1")]), row("x", "d")], "x", "f")).toMatchObject({ kind: "date", day: "2026-12-24", text: "24 Dec 2026" });
});

test("rule 5: an empty test leaves if empty; in and, or and not it counts as no", () => {
  expect(one('if({a} > 1, "x", "y")')).toBeNull();
  expect(one('if({a} > 1, "x", "y")', { a: 2 })).toBe("x");
  expect(one("if({k}, 1, 2)")).toBe("2"); // An unticked Checkbox is no, not empty.
  expect(one("{k}")).toBe(false);
  expect(one("and({a} > 1)")).toBe(false);
  expect(one("and({k}, {a} > 1)", { k: true, a: 2 })).toBe(true);
  expect(one("or({a} > 1, {k})", { k: true })).toBe(true);
  expect(one("or({a} > 1, {k})")).toBe(false);
  expect(one("not({a} > 1)")).toBe(true);
  expect(one("empty({a})")).toBe(true);
  expect(one("empty({a})", { a: 0 })).toBe(false);
  expect(one("empty({t})")).toBe(true);
  expect(one("empty({d})")).toBe(true);
  expect(one("empty({k})")).toBe(false);
  expect(one("empty({a} > 1)")).toBe(true);
  expect(one("{k} = {k}")).toBe(true);
  expect(one("{k} != not({k})")).toBe(true);
});

test("if only counts the branch it takes; everything else lets any error win", () => {
  expect(one("if({a} = 0, 0, 1 / {a})", { a: 0 })).toBe("0");
  expect(one("if({a} = 0, 0, 1 / {a})", { a: 4 })).toBe("0.25");
  expect(one("if(1 / {a} > 0, 1, 2)", { a: 0 })).toBe("!Divided by zero");
  expect(one("or({k}, 1 / {a} > 0)", { k: true, a: 0 })).toBe("!Divided by zero");
  expect(one("and({k}, 1 / {a} > 0)", { a: 0 })).toBe("!Divided by zero");
  expect(one("{b} * (1 / {a})", { a: 0 })).toBe("!Divided by zero"); // An error beats the empty rule.
  expect(one('{t} & 1 / {a}', { a: 0 })).toBe("!Divided by zero");
  expect(one("empty(1 / {a})", { a: 0 })).toBe("!Divided by zero");
});

test("& joins text, numbers and dates as their columns show them", () => {
  expect(one('{t} & ", " & {u}', { t: "Ravi", u: "Pune" })).toBe("Ravi, Pune");
  expect(one('{r} & ""', { r: 1234.5 })).toBe("₹1,234.5");
  expect(one('{r} & ""', { r: 10.005 })).toBe("₹10.005"); // As the Number cell shows it.
  expect(one('{a} & ""', { a: 0.5 })).toBe("0.5");
  expect(one('{r} * 2 & ""', { r: 1234.5 })).toBe("₹2,469");
  expect(one('{r} / 3 & ""', { r: 10 })).toBe("₹3.33"); // Worked out with rupees in it: 2 decimals.
  expect(one('{a} / 3 & ""', { a: 1 })).toBe("0.3333333333");
  expect(one('{d} & ""', { d: "2026-12-20" })).toBe("20 Dec 2026");
  expect(one('"Due " & {d} + 30', { d: "2026-12-20" })).toBe("Due 19 Jan 2027");
  expect(one('"[" & {a} & "]"')).toBe("[]");
  expect(one('"say ""hi"""')).toBe('say "hi"');
  expect(one('{k} & ""')).toBe("!& takes Text, a Number or a Date, not Yes/No");
});

test("round takes a typed whole number of places from 0 to 10", () => {
  expect(one("round({a}, 2)", { a: 2.345 })).toBe("2.35");
  expect(one("round({a}, 2)", { a: -2.345 })).toBe("-2.35");
  expect(one("round({a}, 0)", { a: 2.5 })).toBe("3");
  expect(one("round({a}, 0)", { a: -2.5 })).toBe("-3");
  expect(one("round({a} / 3, 4) * 3", { a: 1 })).toBe("0.9999");
  const refused = "!round takes a typed whole number of places, from 0 to 10";
  expect(one("round({a}, 11)", { a: 1 })).toBe(refused);
  expect(one("round({a}, 1.5)", { a: 1 })).toBe(refused);
  expect(one("round({a}, {b})", { a: 1, b: 1 })).toBe(refused);
  expect(one("round({a}, -1)", { a: 1 })).toBe(refused);
  expect(one("round({a}, 99999999999999999999999999)", { a: 1 })).toBe(refused);
});

// ── Whole-column errors ──────────────────────────────────────────────────────
test("the whole column is checked before any row: one result type, types that fit", () => {
  const pages = [database("d", "", [number("qty", undefined, "Qty"), text("rate", "Rate"), text("", ""), formula("f", "{qty} * {rate}"), formula("g", "{qty} + {}")]), row("x", "d")];
  expect(see(pages, "x", "f")).toBe("!Rate is Text, a Number is needed");
  expect(see(pages, "x", "g")).toBe("!Untitled is Text, a Number is needed");
  expect(checkOf(pages, "d", "f")).toEqual({ error: "Rate is Text, a Number is needed" });
  expect(checkOf([database("d", "", [number("r", "rupees"), formula("f", "{r} * 2")])], "d", "f")).toEqual({ kind: "number", format: "rupees" });
  expect(checkOf([database("d", "", [number("a"), formula("f", "{a} * 2")])], "d", "f")).toEqual({ kind: "number", format: "plain" });
  expect(checkOf([database("d", "", [number("a"), formula("f", "{a} > 2")])], "d", "f")).toEqual({ kind: "bool", format: "plain" });
  expect(checkOf([database("d", "", [number("a")])], "d", "a")).toEqual({ error: "Not a formula" });

  expect(one('"a" + 1')).toBe("!+ takes a Number, not Text");
  expect(one("{d} * 2")).toBe("!d is a Date, a Number is needed");
  expect(one("{d} + {e}")).toBe("!e is a Date, a Number is needed");
  expect(one("5 - {d}")).toBe("!d is a Date, a Number is needed");
  expect(one("-{t}")).toBe("!t is Text, a Number is needed");
  expect(one('if({k}, 1, "a")')).toBe("!Both results of if must be of the same kind");
  expect(one("if({a}, 1, 2)")).toBe("!a is a Number, Yes/No is needed");
  expect(one("and({a})")).toBe("!a is a Number, Yes/No is needed");
  expect(one("{a} = {t}")).toBe("!A Number cannot be compared with Text");
  expect(one("{k} < {k}")).toBe("!Yes/No can only be compared with = and !=");
  expect(one("1 < 2 < 3")).toBe("!Compare two values at a time");
  expect(one("{m}")).toBe("!m is a Multi-select, which formulas cannot use");
  expect(one("{gone} + 1")).toBe("!A column was deleted");
  expect(one("if({k}, 1)")).toBe("!if takes a test and two results");
  expect(one("today(1)")).toBe("!today takes nothing");
  expect(one("average({a})")).toBe("!There is no function called average");
});

test("text that is not a formula gives a plain error and never runs", () => {
  for (const hostile of ["constructor", "__proto__", "constructor()", "toString()", "hasOwnProperty(1)", "{a}.constructor", "alert(1)", "1; 2", "`x`", "{a} => 1", "[a]", "1e5", "#REF!"])
    expect(String(one(hostile, { a: 1 }))).toStartWith("!");
  expect(one("__proto__(1)")).toBe("!There is no function called __proto__");
  expect(one("{__proto__} + 1")).toBe("!A column was deleted");
  expect(one("{constructor}.{toString}")).toBe("!A column was deleted");
  expect(one('"open')).toBe('!A " is not closed');
  expect(one("{a")).toBe("!A { is not closed");
  expect(one("")).toBe("!The formula is empty");
  expect(one("(1 + 2")).toBe("!A ( is not closed");
  expect(one("1 +")).toBe("!The formula stops too early");
  expect(one("1 2")).toBe("!2 is not expected here");
  expect(one("[a] + 1")).toBe("![ is not expected here");
  // A column may really have such an id.
  expect(see([database("d", "", [number("__proto__"), number("constructor"), formula("f", "{__proto__} + {constructor}")]), row("x", "d", { constructor: 2 })], "x", "f")).toBe("2");
});

test("50 levels deep at most, and long or deep text never overflows the stack", () => {
  const nested = (levels: number) => `${"(".repeat(levels)}1${")".repeat(levels)}`;
  expect(one(nested(49))).toBe("1");
  expect(one(nested(51))).toBe("!More than 50 levels deep");
  expect(one(nested(100_000))).toBe("!Longer than 2,000 characters");
  expect(one("(".repeat(1900))).toBe("!More than 50 levels deep");
  expect(one("-".repeat(1900) + "1")).toBe("!More than 50 levels deep");
  expect(one("not(".repeat(60) + "{k}" + ")".repeat(60))).toBe("!More than 50 levels deep");
  expect(one(Array.from({ length: 1000 }, () => "1").join("+"))).toBe("1000"); // 1,999 characters in one chain.
  expect(one(Array.from({ length: 667 }, () => "2").join("*").slice(0, 1999))).toBe("!Too large");
  expect(one(`1${"%".repeat(1999)}`)).toBe("!Too large"); // A hundredth 1,999 times over: too small to hold.
  expect(one(`"${"x".repeat(1990)}" & 1`)).toBe(`${"x".repeat(1990)}1`);
  expect(parse("(".repeat(1900))).toEqual({ error: "More than 50 levels deep", refs: [] });
  expect("tree" in parse("1 + 2")).toBe(true);
  expect(parse("1 + 2")).toBe(parse("1 + 2")); // Kept by its text.
});

test("formulas chained through many columns stop at 50 with an error, not a crash", () => {
  const chain = (length: number) => [
    database("d", "", [formula("f0", "1"), ...Array.from({ length }, (_, i) => formula(`f${i + 1}`, `{f${i}} + 1`))]),
    row("x", "d"),
  ];
  expect(see(chain(40), "x", "f40")).toBe("41");
  expect(see(chain(60), "x", "f60")).toBe("!Too many formulas in a chain");
  expect(see(chain(60), "x", "f49")).toBe("50");
  expect(see(chain(5000), "x", "f5000")).toBe("!Too many formulas in a chain");
});

test("circular formulas are named, in one database and across two", () => {
  const two = [database("d", "", [formula("t", "{a} + 1", undefined, "Total"), formula("a", "{t} - 1", undefined, "Amount"), formula("u", "{a} * 2", undefined, "Uses"), formula("ok", "1")]), row("x", "d")];
  expect(see(two, "x", "t")).toBe("!Total and Amount use each other");
  expect(see(two, "x", "a")).toBe("!Total and Amount use each other");
  expect(see(two, "x", "u")).toBe("!Total and Amount use each other"); // Passed on.
  expect(see(two, "x", "ok")).toBe("1");

  const self = [database("d", "", [formula("t", "{t} + 1", undefined, "Total")]), row("x", "d")];
  expect(see(self, "x", "t")).toBe("!Total uses itself");
  const three = [database("d", "", [formula("a", "{b}", undefined, "A"), formula("b", "{c}", undefined, "B"), formula("c", "{a}", undefined, "C")]), row("x", "d")];
  expect(see(three, "x", "b")).toBe("!A, B and C use each other");
  // Also found in a formula that cannot be read, since its columns are taken from the tokens.
  const broken = [database("d", "", [formula("a", "{b} +", undefined, "A"), formula("b", "{a}", undefined, "B")]), row("x", "d")];
  expect(see(broken, "x", "b")).toBe("!A and B use each other");

  const across = [
    database("c", "Customers", [formula("discount", "sum({customer}.{amount}) / 10", undefined, "Discount")]),
    database("j", "Jobs", [link("customer", "c", "Jobs"), formula("amount", "100 - {customer}.{discount}", undefined, "Amount")]),
    row("ravi", "c"),
    row("j1", "j", { customer: ["ravi"] }),
  ];
  expect(see(across, "ravi", "discount")).toBe("!Discount and Amount use each other");
  expect(see(across, "j1", "amount")).toBe("!Discount and Amount use each other");
});

// ── Links ────────────────────────────────────────────────────────────────────
const shop = (jobs: Page[] = [], more: Page[] = []) => [
  database("i", "Items", [number("rate", "rupees", "Rate"), text("unit", "Unit")]),
  database("c", "Customers", [formula("total", "sum({customer}.{amount})", undefined, "Total"), formula("jobs", "count({customer})"), formula("twice", "{total} * 2")]),
  database("j", "Jobs", [
    link("customer", "c", "Jobs", "Customer"),
    link("item", "i", null, "Item"),
    number("qty", undefined, "Qty"),
    formula("amount", "{qty} * {item}.{rate}", undefined, "Amount"),
    formula("unit", "{item}.{unit}"),
    formula("rates", "sum({item}.{rate})"),
    formula("items", "count({item})"),
  ]),
  row("tea", "i", { rate: 10.5, unit: "kg" }),
  row("rice", "i", { rate: 60 }),
  row("ravi", "c"),
  row("asha", "c"),
  ...jobs,
  ...more,
];

test("the other side of a link is worked out: last column, named by `back`, hidden ones under the database's title", () => {
  const pages = shop();
  const customers = columnsOf(pages, "c");
  expect(customers.map((column) => column.name)).toEqual(["Name", "Total", "jobs", "twice", "Jobs"]);
  expect(customers.at(-1)).toEqual({ id: "customer", name: "Jobs", type: "relation", target: "j", back: "Customer", from: "j", hidden: false });
  expect(columnsOf(pages, "i").at(-1)).toMatchObject({ id: "item", name: "Jobs", target: "j", hidden: true });
  expect(columnsOf(pages, "j").map((column) => column.id)).toEqual(["j.name", "customer", "item", "qty", "amount", "unit", "rates", "items"]);
  expect(columnsOf(pages, "nowhere")).toEqual([]);
  expect(columnsOf(pages, "c")).toBe(customers); // Kept per page list.

  // The other side is there only while its main database is alive and can be read.
  const trashed = pages.map((each) => (each.id === "j" ? { ...each, deletedAt: 1 } : each));
  expect(columnsOf(trashed, "c").map((column) => column.id)).not.toContain("customer");
  const unreadable = pages.map((each) => (each.id === "j" ? { ...each, schema: "{" } : each));
  expect(columnsOf(unreadable, "c").map((column) => column.id)).not.toContain("customer");
  expect(columnsOf(unreadable, "j")).toEqual([]);
});

test("linked rows from either side: doubles count once, gone ids and pages that are no longer rows are ignored", () => {
  const pages = shop(
    [
      row("j1", "j", { customer: ["ravi", "ravi", "gone", "tea", "loose"], item: ["tea", "rice"] }),
      row("j2", "j", { customer: ["ravi", "asha"], item: "tea" }),
      row("j3", "j", { customer: ["ravi"] }, { deletedAt: 5 }),
    ],
    [page("loose", null, { props: writeProps({}) }), row("old", "i", {}, { deletedAt: 5 })],
  );
  const find = (id: string) => pages.find((each) => each.id === id)!;
  const side = (base: string, id: string) => columnsOf(pages, base).find((column) => column.id === id)!;
  const ids = (list: readonly Page[]) => list.map((each) => each.id);

  const main = linkedRows(pages, find("j1"), side("j", "customer"));
  expect([ids(main.alive), ids(main.trashed)]).toEqual([["ravi"], []]);
  expect(ids(linkedRows(pages, find("j1"), side("j", "item")).alive)).toEqual(["tea", "rice"]);
  expect(linkedRows(pages, find("j2"), side("j", "item"))).toEqual({ alive: [], trashed: [] }); // Not a list: reads as none.
  // From the other side a job in the trash simply drops out.
  const back = linkedRows(pages, find("ravi"), side("c", "customer"));
  expect([ids(back.alive), ids(back.trashed)]).toEqual([["j1", "j2"], []]);
  expect(ids(linkedRows(pages, find("asha"), side("c", "customer")).alive)).toEqual(["j2"]);
  expect(ids(linkedRows(pages, find("rice"), side("i", "item")).alive)).toEqual(["j1"]);

  const withTrash = [...pages, row("j4", "j", { item: ["tea", "old"] })];
  const seen = linkedRows(withTrash, withTrash.at(-1)!, side("j", "item"));
  expect([ids(seen.alive), ids(seen.trashed)]).toEqual([["tea"], ["old"]]);
  // With the whole Items database in the trash its links are hidden.
  const hidden = withTrash.map((each) => (each.id === "i" ? { ...each, deletedAt: 9 } : each));
  expect(linkedRows(hidden, hidden.at(-1)!, side("j", "item"))).toEqual({ alive: [], trashed: [] });
});

test("one linked row with a dot: none is empty, two is an error, one in the trash is an error", () => {
  const pages = shop([
    row("one", "j", { item: ["tea", "tea"], qty: 2 }),
    row("none", "j", { qty: 2 }),
    row("two", "j", { item: ["tea", "rice"], qty: 2 }),
    row("gone", "j", { item: ["deleted-forever"], qty: 2 }),
    row("noqty", "j", { item: ["tea"] }),
    row("norate", "j", { item: ["bare"], qty: 2 }),
    row("bare", "i"),
  ]);
  expect(see(pages, "one", "amount")).toBe("₹21"); // In rupees because Rate is.
  expect(see(pages, "one", "unit")).toBe("kg");
  expect(see(pages, "none", "amount")).toBeNull();
  expect(see(pages, "none", "unit")).toBeNull();
  expect(see(pages, "two", "amount")).toBe("!2 linked rows, use sum");
  expect(see(pages, "two", "rates")).toBe("₹70.5");
  expect(see(pages, "two", "items")).toBe("2");
  expect(see(pages, "gone", "amount")).toBeNull(); // Deleted forever: its id is ignored.
  expect(see(pages, "noqty", "amount")).toBeNull();
  expect(see(pages, "norate", "amount")).toBeNull();
  expect(checkOf(pages, "j", "amount")).toEqual({ kind: "number", format: "rupees" });

  const trashed = pages.map((each) => (each.id === "tea" ? { ...each, deletedAt: 3 } : each));
  expect(see(trashed, "one", "amount")).toBe("!Linked row is in the trash");
  expect(see(trashed, "two", "amount")).toBe("!Linked row is in the trash");
  expect(see(trashed, "two", "rates")).toBe("!Linked row is in the trash");
  expect(see(trashed, "two", "items")).toBe("1"); // count only counts the rows that are there.
  expect(see(trashed, "one", "unit")).toBe("!Linked row is in the trash");
});

test("rule 6: sum with no linked rows is 0, empty rows are left out and counted, and the count travels", () => {
  const jobs = [
    row("j1", "j", { customer: ["ravi"], item: ["tea"], qty: 10 }), // 105
    row("j2", "j", { customer: ["ravi"], item: ["tea"] }), // empty
    row("j3", "j", { customer: ["ravi"], item: ["rice"], qty: 1 }), // 60
    row("j4", "j", { customer: ["ravi", "ravi"], item: ["rice"], qty: 0.5 }), // 30
  ];
  const pages = shop(jobs);
  expect(at(pages, "asha", "total")).toMatchObject({ kind: "number", text: "₹0", note: null });
  expect(see(pages, "asha", "jobs")).toBe("0");
  expect(at(pages, "ravi", "total")).toMatchObject({ text: "₹195", note: "1 of 4 linked rows is empty" });
  expect(at(pages, "ravi", "jobs")).toMatchObject({ text: "4", note: null });
  expect(at(pages, "ravi", "twice")).toMatchObject({ text: "₹390", note: "1 of 4 linked rows is empty" });

  const more = shop([...jobs, row("j5", "j", { customer: ["ravi"] })]);
  expect(at(more, "ravi", "total")).toMatchObject({ text: "₹195", note: "2 of 5 linked rows are empty" });

  // The same total used twice is one total; the count rides along through text and yes/no too.
  const twice = (stored: string) => {
    const list = shop(jobs).map((each) => (each.id === "c" ? database("c", "Customers", [formula("f", stored)]) : each));
    return at(list, "ravi", "f");
  };
  expect(twice("sum({customer}.{amount}) + sum({customer}.{amount})")).toMatchObject({ text: "₹390", note: "1 of 4 linked rows is empty" });
  expect(twice("sum({customer}.{amount}) + sum({customer}.{qty})")).toMatchObject({ text: "₹206.5", note: "1 of 4 linked rows is empty" }); // Two totals over the same linked rows: one row is empty, not two.
  expect(twice('if(sum({customer}.{amount}) > 100, "Big", "Small")')).toMatchObject({ kind: "text", text: "Big", note: "1 of 4 linked rows is empty" });
  expect(twice("sum({customer}.{amount}) > 100")).toMatchObject({ kind: "bool", yes: true, note: "1 of 4 linked rows is empty" });
  expect(twice('if({c.name} = "x", sum({customer}.{amount}), 5)')).toMatchObject({ text: "₹5", note: null }); // The branch not taken does not count.
});

test("what happens when rows and databases go to the trash or are deleted", () => {
  const jobs = [row("j1", "j", { customer: ["ravi"], item: ["tea"], qty: 2 }), row("j2", "j", { customer: ["ravi"], item: ["rice"], qty: 1 })];
  const pages = shop(jobs);
  const change = (id: string, more: Partial<Page>) => pages.map((each) => (each.id === id ? { ...each, ...more } : each));
  expect(see(pages, "ravi", "total")).toBe("₹81");

  // A job in the trash drops out of its customer's total and count.
  const jobTrashed = change("j2", { deletedAt: 4 });
  expect([see(jobTrashed, "ravi", "total"), see(jobTrashed, "ravi", "jobs")]).toEqual(["₹21", "1"]);
  // An item in the trash: its job is an error, and so is the customer's total. Loud beats low.
  const itemTrashed = change("rice", { deletedAt: 4 });
  expect(see(itemTrashed, "j2", "amount")).toBe("!Linked row is in the trash");
  expect(see(itemTrashed, "ravi", "total")).toBe("!Linked row is in the trash");
  expect(see(itemTrashed, "ravi", "twice")).toBe("!Linked row is in the trash");
  // An item deleted forever: the pulled value is empty, and counted as empty in the total.
  const itemGone = pages.filter((each) => each.id !== "rice");
  expect(see(itemGone, "j2", "amount")).toBeNull();
  expect(at(itemGone, "ravi", "total")).toMatchObject({ text: "₹21", note: "1 of 2 linked rows is empty" });
  // A row a restore moved to the top level is no longer a row, so links to it are ignored.
  expect(see(change("rice", { parent: null }), "j2", "amount")).toBeNull();

  // The whole Items database in the trash, deleted, or unreadable: every cell of the column says so.
  expect(see(change("i", { deletedAt: 4 }), "j1", "amount")).toBe("!The linked database is in the trash");
  expect(see(change("i", { deletedAt: 4 }), "ravi", "total")).toBe("!The linked database is in the trash"); // Passed on.
  expect(see(pages.filter((each) => each.id !== "i"), "j1", "amount")).toBe("!The linked database was deleted");
  expect(see(change("i", { schema: "{}" }), "j1", "amount")).toBe("!The linked database cannot be read");
  // From the other side: Jobs in the trash, or its Customer column deleted.
  expect(see(change("j", { deletedAt: 4 }), "ravi", "total")).toBe("!The linked database is in the trash");
  expect(see(pages.filter((each) => each.id !== "j"), "ravi", "total")).toBe("!A column was deleted");
  expect(see(change("j", { schema: schemaText("j", [number("qty")]) }), "ravi", "total")).toBe("!A column was deleted");
});

test("links are used with a dot, sum or count, and one step at most", () => {
  const f = (stored: string) => see(shop([row("j1", "j", { customer: ["ravi"], item: ["tea"], qty: 2 })]).map((each) => (each.id === "j" ? database("j", "Jobs", [link("customer", "c", "Jobs", "Customer"), link("item", "i", null, "Item"), number("qty", undefined, "Qty"), formula("f", stored)]) : each)), "j1", "f");
  expect(f("{item}")).toBe("!Item is a link: use it with a column, sum or count");
  expect(f("{item} + 1")).toBe("!Item is a link: use it with a column, sum or count");
  expect(f("{qty}.{rate}")).toBe("!Qty is not a link");
  expect(f("{item}.{gone}")).toBe("!A column was deleted");
  expect(f("{customer}.{customer}.{qty}")).toBe("!Only one step across a link: put a formula in the middle database");
  expect(f("{customer}.{customer}")).toBe("!Jobs is a link: use it with a column, sum or count");
  expect(f("sum({item}.{unit})")).toBe("!Unit is Text, a Number is needed");
  expect(f("sum({qty})")).toBe("!sum takes a link and a column, like sum([Jobs].[Amount])");
  expect(f("count({qty})")).toBe("!count takes a link, like count([Jobs])");
  expect(f("count({item}.{rate})")).toBe("!count takes a link, like count([Jobs])");
  expect(f("count({item}) + sum({item}.{rate}) * {qty}")).toBe("₹22");
  expect(f("{item}.{j.name}")).toBe("!A column was deleted"); // The column is looked up in the linked database …
  expect(f("{item}.{i.name} & \"!\"")).toBe("tea!"); // … where the Name column is the linked row's title.
  expect(f("empty({item}.{rate})")).toBe(false);
  // A hidden other side still works, from Items back to Jobs.
  const items = shop([row("j1", "j", { item: ["tea"], qty: 2 }), row("j2", "j", { item: ["tea"], qty: 3 })]).map((each) =>
    each.id === "i" ? database("i", "Items", [number("rate", "rupees", "Rate"), text("unit", "Unit"), formula("sold", "sum({item}.{qty})")]) : each,
  );
  expect(see(items, "tea", "sold")).toBe("5");
});

// ── Names ────────────────────────────────────────────────────────────────────
test("stored by id, shown by name, and back again, with odd names", () => {
  const pages = [
    database("i", "Items", [number("rate", "rupees", "Rate"), number("p1", undefined, "Price"), number("p2", undefined, "Price")]),
    database("j", "Jobs", [
      number("q", undefined, "Qty [box]"),
      number("w", undefined, 'He said "hi"'),
      number("n", undefined, ""),
      number("e1", undefined, "Caf\u00e9"),
      number("x}y", undefined, "a.b {c}"),
      number("dup1", undefined, "Rate"),
      number("dup2", undefined, "Rate"),
      link("item", "i", null, "Item"),
      link("cust", "c", "Jobs", "Customer"),
    ]),
    database("c", "Customers", [text("city", "City")]),
  ];
  const round = (stored: string, names: string, base = "j") => {
    expect(toNames(pages, base, stored)).toBe(names);
    expect(fromNames(pages, base, names)).toEqual({ stored });
  };
  round("{q} * {w}", '[Qty [box]]] * [He said "hi"]');
  round("{n}+{e1}", "[Untitled]+[Café]");
  round("{x}}y}  -  1", "[a.b {c}]  -  1"); // A } in an id is doubled; spaces are kept as typed.
  round('"{q} [x] ""{w}""" & {j.name}', '"{q} [x] ""{w}""" & [Name]'); // Inside quotes nothing is a column.
  round("{cust}.{city} & {item}.{rate}", "[Customer].[City] & [Item].[Rate]"); // Rate is looked up in Items, where there is one.
  round("sum({cust}.{q})", "sum([Jobs].[Qty [box]]])", "c");
  round("count({item})", "count([Jobs])", "i"); // The hidden other side goes by the main database's title.
  round("{q} +", "[Qty [box]]] +"); // Text that is not a formula yet still goes both ways.
  expect(fromNames(pages, "j", "[Cafe\u0301] + 1")).toEqual({ stored: "{e1} + 1" }); // The same name, typed the other way.

  expect(toNames(pages, "j", "{gone} + {item}.{gone} + {gone}.{q}")).toBe("[deleted column] + [Item].[deleted column] + [deleted column].[deleted column]");
  expect(fromNames(pages, "j", "[deleted column] + 1")).toEqual({ error: "A column was deleted" });
  expect(fromNames(pages, "j", "[Rate] * 2")).toEqual({ error: "Two columns are called Rate. Rename one." });
  expect(fromNames(pages, "j", "[Item].[Price]")).toEqual({ error: "Two columns are called Price. Rename one." });
  expect(fromNames(pages, "j", "[Nope] * 2")).toEqual({ error: "There is no column called Nope" });
  expect(fromNames(pages, "j", "[qty [box]]]")).toEqual({ error: "There is no column called qty [box]" }); // Names match exactly.
  expect(fromNames(pages, "j", "[Qty [box]]].[City]")).toEqual({ error: "Qty [box] is not a link" });
  expect(fromNames(pages, "j", "{q} * 2")).toEqual({ error: "{ is not expected here" });
  expect(fromNames(pages, "j", "2 }")).toEqual({ error: "} is not expected here" });
  expect(fromNames(pages, "j", "[Qty")).toEqual({ error: "A [ is not closed" });
  expect(fromNames(pages, "j", '"open')).toEqual({ error: 'A " is not closed' });
  expect(fromNames(pages, "j", `[Qty [box]]] + ${"1 + ".repeat(600)}1`)).toEqual({ error: "Longer than 2,000 characters" });
});

test("a name shared with a hidden other side is refused, and says which one is hidden and where to show it", () => {
  const items = database("i", "Items", [text("own", "Jobs")]);
  const jobs = (...columns: Column[]) => database("j", "Jobs", columns);
  const where = "“Show in Items” in the menu of the column Item in Jobs. Then rename one.";
  const one = `Two columns are called Jobs. One is hidden. To see it, choose ${where}`;
  const pages = [items, jobs(link("item", "i", null, "Item"))];
  expect(fromNames(pages, "i", "[Jobs]")).toEqual({ error: one });
  expect(fromNames(pages, "i", "count([Jobs])")).toEqual({ error: one });
  // Across a link the hidden one is a column of the linked database.
  expect(fromNames([...pages, database("o", "Orders", [link("what", "i", null, "What")])], "o", "[What].[Jobs]")).toEqual({ error: one });
  // Two links from one database: one shown, then both hidden, then both shown.
  const two = (first: string | null, second: string | null) => fromNames([database("i", "Items", []), jobs(link("item", "i", first, "Item"), link("spare", "i", second, "Spare"))], "i", "count([Jobs])");
  expect(two(null, "Jobs")).toEqual({ error: one });
  expect(two(null, null)).toEqual({ error: `Two columns are called Jobs. They are hidden. To see one, choose ${where}` });
  expect(two("Jobs", "Jobs")).toEqual({ error: "Two columns are called Jobs. Rename one." });
  // Two that can be seen: the hidden third is not what stands in the way.
  const three = [database("i", "Items", [text("a", "Jobs"), text("b", "Jobs")]), jobs(link("item", "i", null, "Item"))];
  expect(fromNames(three, "i", "[Jobs]")).toEqual({ error: "Two columns are called Jobs. Rename one." });
});

test("curly quotes around a text work like straight ones, and are kept as typed", () => {
  const pages = [database("j", "Jobs", [number("q", undefined, "Qty"), number("w", undefined, "The “big” one")])];
  const round = (stored: string, names: string) => {
    expect(fromNames(pages, "j", names)).toEqual({ stored });
    expect(toNames(pages, "j", stored)).toBe(names);
  };
  round("if({q} > 1, “many {q} [x]”, “one”)", "if([Qty] > 1, “many {q} [x]”, “one”)");
  round("{w} & \"a “b” c\"", "[The “big” one] & \"a “b” c\"");
  expect(refsOf("“{q}” & {w}")).toEqual([{ link: null, column: "w" }]);

  expect(one("“a”")).toBe("a");
  expect(one("“a“ & “b\" & ”c”")).toBe("abc"); // Any of the three ends it: what comes out depends on where the caret was.
  expect(one("empty(“”)")).toBe(true);
  expect(one("“say ””hi”””")).toBe("say ”hi”"); // Written twice it is the mark itself, as with straight ones.
  expect(one('"a “b” c"')).toBe("a “b” c");
  expect(one('"“"')).toBe("“");
  expect(fromNames(pages, "j", "“open")).toEqual({ error: "A “ is not closed" });
  expect(fromNames(pages, "j", '"open”')).toEqual({ error: 'A " is not closed' });
  expect(fromNames(pages, "j", "‘a’")).toEqual({ error: "‘ is not expected here" });
});

test("the columns a stored formula uses are read from its tokens, also when it cannot be read", () => {
  expect(refsOf('{a} + "x{b}" + {c}.{d} + sum({e}.{f}) + (')).toEqual([
    { link: null, column: "a" },
    { link: "c", column: "d" },
    { link: "e", column: "f" },
  ]);
  expect(refsOf('"open {a}')).toEqual([]);
  expect(refsOf("{a}}b} {a")).toEqual([{ link: null, column: "a}b" }]);

});

// ── Storage ──────────────────────────────────────────────────────────────────
test("the two new column types are read, and no formula text makes a database unreadable", () => {
  const read = (columns: unknown[]) => readSchema(JSON.stringify({ v: 1, columns: [{ id: "n", name: "Name", type: "title" }, ...columns], tabs: { table: tab, board: tab, calendar: tab } }));
  const stage2 = [{ id: "a", name: "Amount", type: "number", format: "rupees" }, { id: "s", name: "S", type: "select", choices: [{ id: "1", label: "x", colour: "grey" }] }];
  expect(read(stage2)).toEqual({ columns: [{ id: "n", name: "Name", type: "title" }, ...stage2], tabs: { table: tab, board: tab, calendar: tab } } as DatabaseSchema);

  expect(read([{ id: "l", name: "L", type: "relation", target: "x", back: null }])).not.toBe("unreadable");
  expect(read([{ id: "l", name: "L", type: "relation", target: "x", back: "Jobs" }])).not.toBe("unreadable");
  expect(read([{ id: "l", name: "L", type: "relation", target: "x" }])).toBe("unreadable");
  expect(read([{ id: "l", name: "L", type: "relation", back: null }])).toBe("unreadable");
  expect(read([{ id: "f", name: "F", type: "formula" }])).toBe("unreadable");
  for (const hostile of ["", "((((", "{", '"', "constructor", "x".repeat(100_000)])
    expect(read([{ id: "f", name: "F", type: "formula", formula: hostile, format: "rupees" }])).not.toBe("unreadable");

  const relation = link("l", "x", null);
  const worked = formula("f", "1");
  expect(fits(["a", "b"], relation)).toBe(true);
  expect(fits([], relation)).toBe(true);
  expect(fits(["a", 1], relation)).toBe(false);
  expect(fits("a", relation)).toBe(false);
  expect(fits(5, worked)).toBe(false);
  expect(wordsOf(["a"], relation)).toEqual([]);
  expect(wordsOf("5", worked)).toEqual([]);
  expect(propsText({ l: ["row-id"], f: "5", t: "kept" }, [relation, worked, text("t")])).toBe("kept");
  expect(convert(["a"], relation, text("t"))).toBeUndefined();
  expect(convert(["a"], relation, relation)).toBeUndefined();
  expect(convert("a", text("t"), relation)).toBeUndefined();
  expect(convert("1", text("t"), worked)).toBeUndefined();
  expect(convert("1", worked, text("t"))).toBeUndefined();
});

// ── Speed ────────────────────────────────────────────────────────────────────
test("results are kept per page list and day", () => {
  const pages = [database("d", "", [number("a"), formula("f", "{a} * 2"), formula("t", "today()")]), row("x", "d", { a: 2 })];
  expect(at(pages, "x", "f")).toBe(at(pages, "x", "f"));
  expect(shown(at(pages, "x", "t"))).toBe(TODAY);
  expect(shown(at(pages, "x", "t", "2026-12-24"))).toBe("2026-12-24"); // A new day works it out again.
  expect(at([...pages], "x", "f")).not.toBe(at(pages, "x", "f"));
  // An unsaved formula is checked by handing in a list with the schema swapped.
  const draft = pages.map((each) => (each.id === "d" ? database("d", "", [number("a"), formula("f", "{a} * 3")]) : each));
  expect([see(draft, "x", "f"), see(pages, "x", "f")]).toEqual(["6", "4"]);
  // Asking for something that is not a formula, or not a row, is an error and not a crash.
  expect(see(pages, "x", "a")).toBe("!Not a formula");
  expect(see(pages, "d", "f")).toBe("!Not a formula");
});

test("2,000 jobs, 200 customers and 5 formulas, 2 of them across links, are quick and exact", () => {
  const pages = [
    database("i", "Items", [number("rate", "rupees")]),
    database("c", "Customers", [formula("total", "sum({customer}.{total})")]),
    database("j", "Jobs", [
      link("customer", "c", "Jobs"),
      link("item", "i", "Jobs"),
      number("qty"),
      formula("amount", "{qty} * {item}.{rate}"),
      formula("gst", "{amount} * 18%"),
      formula("total", "{amount} + {gst}"),
      formula("status", 'if({total} > 100, "Big", "Small")'),
    ]),
    ...Array.from({ length: 20 }, (_, i) => row(`i${i}`, "i", { rate: 10.03 })),
    ...Array.from({ length: 200 }, (_, i) => row(`c${i}`, "c")),
    ...Array.from({ length: 2000 }, (_, i) => row(`j${i}`, "j", { customer: [`c${i % 200}`], item: [`i${i % 20}`], qty: 1 })),
  ];
  const started = performance.now();
  for (const each of pages) {
    if (each.parent === "j") for (const column of ["amount", "gst", "total", "status"]) at(pages, each.id, column);
    if (each.parent === "c") at(pages, each.id, "total");
  }
  const took = performance.now() - started;
  // Each job: 10.03 + 1.81 (1.8054 rounded) = 11.84. Ten jobs per customer.
  expect(see(pages, "j1999", "total")).toBe("₹11.84");
  expect(see(pages, "j1999", "status")).toBe("Small");
  expect(see(pages, "c7", "total")).toBe("₹118.4");
  expect(took).toBeLessThan(1500); // Generous: a few milliseconds on this Mac.
});

// ── After review ─────────────────────────────────────────────────────────────
test("empty linked rows are counted as rows: two totals over the same link do not count one row twice", () => {
  const pages = [
    database("c", "Customers", [
      formula("both", "sum({customer}.{amount}) + sum({customer}.{gst})"),
      formula("one", "sum({customer}.{amount})"),
      formula("mixed", "sum({customer}.{amount}) + sum({customer}.{paid})"),
      formula("via", "{one} + sum({customer}.{paid})"),
      formula("two", "sum({customer}.{amount}) + sum({second}.{amount})"),
    ]),
    database("j", "Jobs", [link("customer", "c", "Jobs"), link("second", "c", "More"), number("amount"), number("gst"), number("paid")]),
    row("ravi", "c"),
    row("asha", "c"),
    row("j1", "j", { customer: ["ravi"], second: ["ravi"], amount: 100, gst: 18, paid: 1 }),
    row("j2", "j", { customer: ["ravi", "asha"], second: ["ravi"], amount: 50, gst: 9 }),
    row("j3", "j", { customer: ["ravi", "asha"], second: ["ravi"] }),
  ];
  expect(at(pages, "ravi", "both")).toMatchObject({ text: "177", note: "1 of 3 linked rows is empty" });
  expect(at(pages, "ravi", "mixed")).toMatchObject({ text: "151", note: "2 of 3 linked rows are empty" }); // j3 has neither, j2 no Paid.
  // Through another formula it is still the same rows; asking twice changes nothing in what was kept.
  expect(at(pages, "ravi", "via")).toMatchObject({ text: "151", note: "2 of 3 linked rows are empty" });
  expect(at(pages, "ravi", "one")).toMatchObject({ text: "150", note: "1 of 3 linked rows is empty" });
  expect(at(pages, "ravi", "one").skipped!.get("ravi\ncustomer")!.empty.size).toBe(1);
  // Another link, or another row, is another set of rows and adds up.
  expect(at(pages, "ravi", "two")).toMatchObject({ text: "300", note: "2 of 6 linked rows are empty" });
  expect(at(pages, "asha", "both")).toMatchObject({ text: "59", note: "1 of 2 linked rows is empty" });
});

test("a cell cannot be made to work for long: numbers past about 4,000 bits are Too large", () => {
  const values = { a: 1.2345678901234567e308, b: 9.87654321987654e-300, c: 5e-324 };
  const started = performance.now();
  // 1,000 parts each: products and quotients of the largest and smallest numbers a cell can hold.
  expect(one(Array.from({ length: 249 }, () => "{a}/{b}").join("*"), values)).toBe("!Too large");
  expect(one(Array.from({ length: 249 }, () => "{b}/{a}").join("*"), values)).toBe("!Too large");
  expect(one(Array.from({ length: 250 }, () => "{a}*{b}").join("+"), values)).not.toBeNull();
  expect(one(Array.from({ length: 300 }, () => "{c}").join("*"), values)).toBe("!Too large");
  expect(one(`${Array.from({ length: 249 }, () => "{a}/{b}").join("*")}`.replace(/\*/g, "/"), values)).toBe("!Too large");
  expect(one(`1${"0".repeat(1990)}`)).toBe("!Too large"); // A typed number that big is an ordinary error.
  expect(one(`0.${"0".repeat(1990)}1 * 2`)).toBe("!Too large");
  expect(one("{a} / {a}", values)).toBe("1"); // The largest stored number is still fine to work with.
  // Stored numbers of any size still read; only working on with them is held to the ceiling, and the end to 10,00,000 crore.
  expect(one("{a} + 0", values)).toBe("!Too large");
  expect(one("{a} > 5", values)).toBe(true);
  expect(one("{a} - {a}", values)).toBe("0");
  expect(one("-{a} < {c}", values)).toBe(true);
  expect(one("{c} > 0", values)).toBe(true);
  expect(one('{a} & ""', { a: 1e308 })).toBe(`1${"0".repeat(308)}`);
  expect(one("{a} * {a}", values)).toBe("!Too large");
  expect(one("{c} * 2", values)).toBe("!Too large"); // 324 decimals are past it too.
  expect(performance.now() - started).toBeLessThan(500);
  // What the view calls outside any catch never throws, also for the largest beside the smallest.
  expect(numberText(total([1e308, 5e-324, -1e308]), {})).toBe("0");
  expect(numberText(total([1e308, 5e-324]), {})).toBe(`1${"0".repeat(308)}`);
  expect(numberText(total(Array.from({ length: 2000 }, (_, i) => (i % 2 ? 1.7976931348623157e308 : 5e-324 * (i + 1)))), { format: "rupees" }).startsWith("₹")).toBe(true);
  expect(numberText(5e-324, { format: "rupees" })).toBe(`₹0.${"0".repeat(323)}5`);
  expect(numberText(exactOf(Number.NaN), {})).toBe("0");
  expect(numberText(Number.POSITIVE_INFINITY, {})).toBe("0");
});

test("text order does not depend on the machine, and <= is never yes where neither < nor = is", () => {
  // The collator calls these two equal, as the second only adds a character without width.
  const pair = { t: "a", u: "a\u200b" };
  expect(new Intl.Collator("en").compare(pair.t, pair.u)).toBe(0);
  for (const values of [pair, { t: pair.u, u: pair.t }, { t: "a", u: "a" }, { t: "a", u: "b" }, { t: "\u{1f600}", u: "\uff5e" }]) {
    const ask = (sign: string) => one(`{t} ${sign} {u}`, values);
    expect(ask("<=")).toBe(ask("<") === true || ask("=") === true);
    expect(ask(">=")).toBe(ask(">") === true || ask("=") === true);
    expect(ask("<")).toBe(ask(">=") === false);
    expect(ask("!=")).toBe(ask("=") === false);
  }
  expect(one("{t} = {u}", pair)).toBe(false);
  expect(one("{t} < {u}", pair)).toBe(true); // Decided by the characters themselves.
  expect(one('"a" < "B"')).toBe(true); // Dictionary order, not capitals first.
  expect(one('"b" < "A"')).toBe(false);
  expect(one('"é" < "f"')).toBe(true);
});

test("the count of linked rows travels too: one empty job under three customers is 1 of 12", () => {
  const jobs = Array.from({ length: 12 }, (_, i) => row(`j${i}`, "j", { customer: [`c${i % 3}`], ...(i !== 7 && { amount: 10 }) }));
  const pages = [
    database("r", "Regions", [formula("total", "sum({region}.{total})"), formula("twice", "{total} + sum({region}.{total})"), formula("plain", "sum({region}.{size})")]),
    database("c", "Customers", [link("region", "r", "Customers"), number("size"), formula("total", "sum({customer}.{amount})")]),
    database("j", "Jobs", [link("customer", "c", "Jobs"), number("amount")]),
    row("north", "r"),
    row("south", "r"),
    ...["c0", "c1", "c2"].map((id) => row(id, "c", { region: ["north"], ...(id !== "c2" && { size: 1 }) })),
    ...jobs,
  ];
  expect(at(pages, "c1", "total")).toMatchObject({ text: "30", note: "1 of 4 linked rows is empty" });
  expect(at(pages, "c0", "total")).toMatchObject({ text: "40", note: null });
  expect(at(pages, "north", "total")).toMatchObject({ text: "110", note: "1 of 12 linked rows is empty" });
  expect(at(pages, "north", "twice")).toMatchObject({ text: "220", note: "1 of 12 linked rows is empty" });
  // The rows counted are those of the link that has the empty one: here the three customers themselves.
  expect(at(pages, "north", "plain")).toMatchObject({ text: "2", note: "1 of 3 linked rows is empty" });
  expect(at(pages, "south", "total")).toMatchObject({ text: "0", note: null, skipped: null }); // No linked rows, nothing to tell.
});

test("a value pulled from above many totals shares their list, and adding to it changes no other cell", () => {
  const pages = [
    database("r", "Regions", [formula("total", "sum({region}.{total})")]),
    database("c", "Customers", [link("region", "r", "Customers"), formula("total", "sum({customer}.{amount})"), formula("above", "{region}.{total}")]),
    database("j", "Jobs", [
      link("customer", "c", "Jobs"),
      link("parts", "p", "Jobs"),
      number("amount"),
      formula("share", "{amount} / {customer}.{above} * 100"),
      formula("more", "{share} + sum({parts}.{cost})"),
      formula("both", "{share} + {share} + {customer}.{above}"),
    ]),
    database("p", "Parts", [number("cost")]),
    row("north", "r"),
    row("ravi", "c", { region: ["north"] }),
    row("asha", "c", { region: ["north"] }),
    row("j1", "j", { customer: ["ravi"], parts: ["p1", "p2"], amount: 50 }),
    row("j2", "j", { customer: ["asha"], amount: 150 }),
    row("j3", "j", { customer: ["asha"] }),
    row("p1", "p", { cost: 5 }),
    row("p2", "p"),
  ];
  const above = at(pages, "north", "total");
  expect(above).toMatchObject({ text: "200", note: "1 of 3 linked rows is empty" });
  // The links read above: three totals. Every job takes that list as it is, since a copy in each of 2,000 rows is slow.
  expect(at(pages, "j1", "share")).toMatchObject({ text: "25", note: "1 of 3 linked rows is empty" });
  expect(at(pages, "j1", "share").skipped).toBe(above.skipped);
  expect(at(pages, "j1", "both").skipped).toBe(above.skipped);
  // A total of its own goes into a list of its own.
  expect(at(pages, "j1", "more")).toMatchObject({ text: "30", note: "2 of 5 linked rows are empty" });
  expect(above.skipped!.size).toBe(3);
  expect(at(pages, "j2", "share")).toMatchObject({ text: "75", note: "1 of 3 linked rows is empty" });
  expect(at(pages, "j2", "more")).toMatchObject({ text: "75", note: "1 of 3 linked rows is empty" });
});
