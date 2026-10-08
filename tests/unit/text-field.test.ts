import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { TextField } from "@/components/text-field";

const html = (props: Record<string, unknown>) => renderToStaticMarkup(createElement(TextField, { label: "Fee", id: "fee", ...props }));
const described = (markup: string) => /aria-describedby="([^"]*)"/.exec(markup)?.[1];

test("a hint is shown under the field and the field points to it without being marked invalid", () => {
  const out = html({ hint: "Dollars" });
  expect(out).toContain('<p id="fee-hint"');
  expect(described(out)).toBe("fee-hint");
  expect(out).not.toContain("aria-invalid=");
});

test("with an error and a hint the field points to the error first", () => {
  const out = html({ hint: "Dollars", error: "Too much" });
  expect(described(out)).toBe("fee-error fee-hint");
  expect(out).toContain('aria-invalid="true"');
});

test("an outside error id comes before the hint, and a field with neither points to nothing", () => {
  expect(described(html({ hint: "Dollars", errorId: "form-error" }))).toBe("form-error fee-hint");
  expect(described(html({ errorId: "form-error" }))).toBe("form-error");
  expect(html({})).not.toContain("aria-describedby");
});
