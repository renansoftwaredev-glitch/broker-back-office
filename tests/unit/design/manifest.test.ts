import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";

// The install manifest (engine Task 90): its colours are the light theme's design tokens. Broker P0 Task 9: its name is the copy's brand
// and its icon the neutral app icon.
vi.mock("@/lib/brand", () => ({ getBrand: async () => ({ name: "Acme Funding", logoUrl: null, supportEmail: null, supportPhone: null }) }));
const { default: manifest } = await import("@/app/manifest");
const css = readFileSync(new URL("../../../src/app/globals.css", import.meta.url), "utf8");
const root = /:root(?:,\s*\.light)?\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
const token = (name: string) => new RegExp(String.raw`--${name}\s*:\s*([^;]+);`).exec(root)?.[1]?.trim() ?? "";

/** `oklch(L C H)` -> `#rrggbb` (CSS Color 4: OKLCH -> OKLab -> linear sRGB -> sRGB, clamped). */
function hex(color: string): string {
  const m = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)$/.exec(color);
  if (!m) throw new Error(`not a plain oklch(L C H) color: ${color}`);
  const [L, C, H] = [Number(m[1]), Number(m[2]), (Number(m[3]) * Math.PI) / 180];
  const [a, b] = [C * Math.cos(H), C * Math.sin(H)];
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s];
  return `#${linear
    .map((x) => Math.min(1, Math.max(0, x)))
    .map((x) => Math.round((x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055) * 255).toString(16).padStart(2, "0"))
    .join("")}`;
}

test("the manifest's colours are the --primary and --background tokens", async () => {
  const m = await manifest();
  expect(m.theme_color).toBe(hex(token("primary")));
  expect(m.background_color).toBe(hex(token("background")));
});

test("the brand's name, standalone from /, with the app's SVG icon", async () => {
  const m = await manifest();
  expect([m.name, m.short_name, m.start_url, m.display]).toEqual(["Acme Funding", "Acme Funding", "/", "standalone"]);
  expect(m.icons).toEqual([{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }]);
  expect(readFileSync("src/app/icon.svg", "utf8")).toMatch(/^<svg [^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  expect(JSON.stringify(m)).not.toMatch(/Trifecta|Credit Solutions/);
});
