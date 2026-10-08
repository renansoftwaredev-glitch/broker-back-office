import { expect, type Locator } from "@playwright/test";

// Chromium reports a token written as oklch() in whatever form the CSS pipeline left it (here a lab() override of a hex fallback), so a
// colour is never compared as text. Both sides are painted on a 1x1 canvas and read back as sRGB, then compared per channel.
// A colour the browser cannot parse throws instead of silently reading back as black.

/** Asserts that `property` (a CSS colour property such as "outline-color") of the element is `expected`, within `tolerance` per RGBA channel. */
export async function expectColor(locator: Locator, property: string, expected: string, tolerance = 1) {
  await expect
    .poll(
      () =>
        locator.evaluate(
          (element, { property, expected }) => {
            const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
            const paint = (color: string) => {
              const probe = (sentinel: string) => {
                context.clearRect(0, 0, 1, 1);
                context.fillStyle = sentinel;
                context.fillStyle = color;
                context.fillRect(0, 0, 1, 1);
                return context.fillStyle;
              };
              if (probe("#010203") !== probe("#fdfcfb")) throw new Error(`not a colour the browser parses: ${color}`);
              return Array.from(context.getImageData(0, 0, 1, 1).data);
            };
            const actual = paint(getComputedStyle(element).getPropertyValue(property));
            const wanted = paint(expected);
            return Math.max(...actual.map((channel, i) => Math.abs(channel - wanted[i]!)));
          },
          { property, expected },
        ),
      { message: `${property} should be ${expected} (largest channel difference, 0..255)` },
    )
    .toBeLessThanOrEqual(tolerance);
}
