import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

// Reads the oklch(L C H) tokens of src/app/globals.css (`:root` = light, `:root` overlaid with `.dark` = dark) and checks the WCAG 2.2 AA
// contrast of every pair in PAIRS. A token that is missing, or that is not a plain oklch(L C H), fails the pair that uses it.
const css = readFileSync(new URL("../../../src/app/globals.css", import.meta.url), "utf8");

function tokens(selector: RegExp): Map<string, string> {
  const body = selector.exec(css)?.[1] ?? "";
  return new Map([...body.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
}
const LIGHT = tokens(/:root(?:,\s*\.light)?\s*\{([^}]*)\}/);
const DARK = new Map([...LIGHT, ...tokens(/\.dark\s*\{([^}]*)\}/)]);

type Theme = "light" | "dark";

/** `oklch(L C H)` -> relative luminance (CSS Color 4: OKLCH -> OKLab -> linear sRGB, clamped to 0..1; WCAG 2.x luminance weights). */
function luminance(color: string): number {
  const m = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)$/.exec(color);
  if (!m) throw new Error(`not a plain oklch(L C H) color: ${color}`);
  const [L, C, H] = [Number(m[1]), Number(m[2]), (Number(m[3]) * Math.PI) / 180];
  const a = C * Math.cos(H);
  const b = C * Math.sin(H);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  const r = clamp(4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s);
  const g = clamp(-1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s);
  const bl = clamp(-0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s);
  return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
}

function contrast(fg: string, bg: string): number {
  const [hi, lo] = [luminance(fg), luminance(bg)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

function ratio(theme: Theme, fg: string, bg: string): number {
  const map = theme === "light" ? LIGHT : DARK;
  const get = (name: string) => {
    const v = map.get(name);
    if (v === undefined) throw new Error(`--${name} is not defined in the ${theme} theme`);
    return v;
  };
  return contrast(get(fg), get(bg));
}

test("the converter reproduces the direction's figures", () => {
  expect(contrast("oklch(1 0 0)", "oklch(0 0 0)")).toBeCloseTo(21, 1);
  expect(ratio("light", "foreground", "background")).toBeCloseTo(17.03, 1);
  expect(ratio("dark", "sidebar-primary", "sidebar")).toBeCloseTo(11.41, 1);
});

const TEXT = 4.5;
const UI = 3;
const PAIRS: [string, string, number][] = [
  ["foreground", "background", TEXT], ["foreground", "card", TEXT], ["foreground", "muted", TEXT],
  ["card-foreground", "card", TEXT], ["popover-foreground", "popover", TEXT], ["accent-foreground", "accent", TEXT],
  ["muted-foreground", "card", TEXT], ["muted-foreground", "background", TEXT], ["muted-foreground", "muted", TEXT],
  ["primary-foreground", "primary", TEXT], ["secondary-foreground", "secondary", TEXT],
  ["success", "success-soft", TEXT], ["destructive", "destructive-soft", TEXT], ["destructive", "card", TEXT],
  ["primary-foreground", "destructive", TEXT], ["brand", "card", TEXT],
  ["sidebar-foreground", "sidebar", TEXT], ["sidebar-muted", "sidebar", TEXT], ["sidebar-primary", "sidebar", TEXT],
  ["sidebar-accent-foreground", "sidebar-accent", TEXT], ["sidebar-primary", "sidebar-accent", TEXT], ["sidebar-muted", "sidebar-accent", TEXT],
  ["muted-foreground", "accent", TEXT], ["muted-foreground", "popover", TEXT], ["brand", "brand-soft", TEXT],
  ["ring", "card", UI], ["ring", "background", UI], ["ring", "muted", UI],
  ["sidebar-ring", "sidebar", UI], ["sidebar-ring", "sidebar-accent", UI], ["input", "card", UI], ["chart-2", "card", UI],
  // The proposal (PG18): brass section numbers on the page, white on the brass Recommended badge, and the cover's text and brass on ink.
  ["brand", "background", TEXT], ["card", "brand", TEXT],
  ["cover-foreground", "cover", TEXT], ["cover-muted", "cover", TEXT], ["cover-brass", "cover", TEXT],
  // Task 95 (design direction §4): status and setup chips, the attention line, the flow's canvas and brass text on brass-soft
  ["warning", "warning-soft", TEXT], ["warning", "card", TEXT], ["warning", "background", TEXT], ["foreground", "warning-soft", TEXT],
  ["info", "info-soft", TEXT], ["info", "card", TEXT], ["muted-foreground", "secondary", TEXT], ["success", "card", TEXT],
  ["foreground", "surface-2", TEXT], ["muted-foreground", "surface-2", TEXT], ["brand-strong", "brand-soft", TEXT], ["brand-strong", "card", TEXT],
  ["primary", "secondary", UI], ["muted-foreground", "card", UI],
  // Task 98-1: a pack's tags in words, as chips (foreground on the quiet chip fill)
  ["foreground", "secondary", TEXT],
  // Task 98-2: the chosen contact in New deal / New invoice (a brass-soft row with its name and phone), and the deal rail's destructive icon
  ["foreground", "brand-soft", TEXT], ["muted-foreground", "brand-soft", TEXT], ["destructive", "card", UI],
  // Task R4b-4 fix round 1 (Ruling EN351): the top bar's green phone button, its words on the success colour, and its edge on the bar
  ["primary-foreground", "success", TEXT], ["success", "card", UI],
];

// PG18 names the two brass values; the tokens are those colours exactly.
test("brass is #8f611e on the light page and #e1bf80 on the cover's ink", () => {
  expect(LIGHT.get("brand")).toBe("oklch(0.53 0.1 72)"); // #8f611e
  expect(LIGHT.get("cover-brass")).toBe("oklch(0.82 0.09 82)"); // #e1bf80
  expect(LIGHT.get("cover")).toBe("oklch(0.205 0.035 263)"); // #0f1727
  expect(contrast(LIGHT.get("brand")!, LIGHT.get("card")!)).toBeCloseTo(5.38, 1);
});
const CASES: [Theme, string, string, number][] = (["light", "dark"] as const).flatMap((t) =>
  PAIRS.map(([fg, bg, min]): [Theme, string, string, number] => [t, fg, bg, min]),
);

test.each(CASES)("%s: %s on %s is at least %d:1", (theme, fg, bg, min) => {
  expect(ratio(theme, fg, bg)).toBeGreaterThanOrEqual(min);
});

// A proposal page keeps the document light under a dark `theme` cookie with its own rule (a selector list would become :is(), lifting
// every :root in it above .dark). Its values are the light theme's.
test("a proposal page keeps the light background, text, cards, popovers and color scheme around it", () => {
  const PROPOSAL = tokens(/:root:has\(\[data-proposal\]\)\s*\{([^}]*)\}/);
  expect([...PROPOSAL.keys()]).toEqual(["background", "foreground", "card", "card-foreground", "popover", "popover-foreground"]);
  for (const [name, value] of PROPOSAL) expect(value, name).toBe(LIGHT.get(name));
  expect(css).toMatch(/:root:has\(\[data-proposal\]\)\s*\{\s*color-scheme:\s*light;/);
  // Each pair the override sets, read from the override itself, passes AA text contrast.
  for (const [fg, bg] of [["foreground", "background"], ["card-foreground", "card"], ["popover-foreground", "popover"], ["foreground", "card"]] as const)
    expect(contrast(PROPOSAL.get(fg)!, PROPOSAL.get(bg)!), `${fg} on ${bg}`).toBeGreaterThanOrEqual(TEXT);
});

// Tailwind's own shadow-lg/xl/2xl are untinted black. Anything that uses them (the shadcn dialogs, menus, selects and sheets added later)
// gets the ink-tinted popover shadow instead.
test.each(["lg", "xl", "2xl"])("shadow-%s maps to the ink-tinted --elev-md", (size) => {
  expect(css).toMatch(new RegExp(String.raw`--shadow-${size}:\s*var\(--elev-md\)`));
});

// The direction doc quotes shadcn's faint-ring class (focus-visible:ring-ring/50) as the thing to replace. Tailwind would turn that
// quote into a real, dead rule if it scanned docs/, so globals.css keeps docs/ out of the class scan.
test("Tailwind does not scan docs/ for class names", () => {
  expect(css).toMatch(/@source not "\.\.\/\.\.\/docs";/);
});
