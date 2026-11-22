import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { type SignerField, SignerFields } from "@/components/signing-fields-form";

const field = (over: Partial<SignerField>): SignerField => ({ id: 1, kind: "text", page: 1, x: 0.1, y: 0.1, w: 0.3, h: 0.05, required: true, label: null, prefill: null, value: null, ...over });
const tag = (html: string, start: string) => html.slice(html.indexOf(start), html.indexOf(">", html.indexOf(start)) + 1);

// Task ES-2a (item 10): each new kind is a plain form control, so the sign form posts it without JavaScript (field-<id>)
test("a number is a decimal box, a dropdown a native list, a radio group a set of radio buttons, each named field-<id>", () => {
  const html = renderToStaticMarkup(
    createElement(SignerFields, {
      fields: [
        field({ id: 1, kind: "number", label: "Seats" }),
        field({ id: 2, kind: "dropdown", label: "Plan", options: ["Starter", "Growth"], value: "Growth" }),
        field({ id: 3, kind: "radio", label: "Pay by", options: ["Card", "Bank transfer"], required: false }),
      ],
    }),
  );
  const number = tag(html, '<input id="field-1"');
  for (const part of ['inputMode="decimal"', 'required=""', 'pattern="-?[0-9]+(\\.[0-9]+)?"', 'name="field-1"']) expect(number).toContain(part);
  expect(html).toContain("A number such as 1250 or 12.5, with no commas or spaces.");
  const list = tag(html, '<select id="field-2"');
  for (const part of ['name="field-2"', 'required=""']) expect(list).toContain(part);
  expect(html).toContain('<option value="Growth" selected="">Growth</option>');
  expect(html).toContain("Pay by, page 1 (optional)</legend>");
  const radios = html.split("<input").filter((t) => t.includes('type="radio"'));
  expect(radios).toHaveLength(2);
  expect(radios.every((t) => t.includes('name="field-3"') && !t.slice(0, t.indexOf(">")).includes("required"))).toBe(true); // an optional group
});
