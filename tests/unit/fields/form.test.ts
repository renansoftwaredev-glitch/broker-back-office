import { describe, expect, it } from "vitest";
import { customFormValue, toFieldDefs } from "@/lib/fields/form";
import { validateCustom } from "@/lib/fields/validate";

describe("customFormValue", () => {
  it("shows stored cents as the dollars the form accepts back", () => {
    expect(customFormValue("money", 125050)).toBe("1250.50");
    expect(customFormValue("money", 700)).toBe("7.00");
    expect(customFormValue("money", 0)).toBe("0.00");
  });

  it("round-trips through validateCustom unchanged", () => {
    const defs = [
      { key: "price", type: "money" },
      { key: "ok", type: "boolean" },
      { key: "tel", type: "phone" },
      { key: "year", type: "number" },
      { key: "kinds", type: "multi-select", options: ["AC", "Furnace"] },
    ];
    const stored = { price: 125050, ok: false, tel: "+12124567890", year: 2015, kinds: ["AC", "Furnace"] };
    const form = Object.fromEntries(defs.map((def) => [def.key, customFormValue(def.type, stored[def.key as keyof typeof stored])]));
    expect(validateCustom(defs, form)).toEqual({ ok: true, value: stored });
  });

  it("prints the other types as text", () => {
    expect(customFormValue("boolean", true)).toBe("true");
    expect(customFormValue("phone", "+12124567890")).toBe("(212) 456-7890");
    expect(customFormValue("multi-select", ["AC"])).toEqual(["AC"]);
    expect(customFormValue("date", "2026-10-07")).toBe("2026-10-07");
  });

  it("is empty for a missing or unexpected value", () => {
    expect(customFormValue("text", null)).toBe("");
    expect(customFormValue("multi-select", undefined)).toEqual([]);
    expect(customFormValue("money", "12")).toBe("");
    expect(customFormValue("text", { a: 1 })).toBe("");
  });
});

describe("toFieldDefs", () => {
  it("keeps only string options", () => {
    expect(toFieldDefs([{ key: "k", label: "K", type: "dropdown", options: ["a", 2, null, "b"], required: true }])).toEqual([
      { key: "k", label: "K", type: "dropdown", options: ["a", "b"], required: true },
    ]);
    expect(toFieldDefs([{ key: "k", label: "K", type: "text", options: null, required: false }])[0]!.options).toEqual([]);
  });
});
