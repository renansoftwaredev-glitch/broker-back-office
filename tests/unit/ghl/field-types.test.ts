import { expect, test } from "vitest";
import { fromGhlType, GHL_BOOLEAN_OPTIONS, toGhlType } from "@/lib/ghl/field-types";

test("toGhlType maps every local field type", () => {
  expect(
    Object.fromEntries(["text", "number", "money", "date", "boolean", "dropdown", "multi-select", "phone", "email", "url"].map((t) => [t, toGhlType(t)])),
  ).toEqual({
    text: "TEXT",
    number: "NUMERICAL",
    money: "MONETORY",
    date: "DATE",
    boolean: "SINGLE_OPTIONS",
    dropdown: "SINGLE_OPTIONS",
    "multi-select": "MULTIPLE_OPTIONS",
    phone: "PHONE",
    email: "TEXT",
    url: "TEXT",
  });
  expect(GHL_BOOLEAN_OPTIONS).toEqual(["Yes", "No"]);
});

test("fromGhlType maps GoHighLevel data types back, and anything else is text", () => {
  expect(
    Object.fromEntries(
      ["TEXT", "LARGE_TEXT", "NUMERICAL", "FLOAT", "MONETORY", "DATE", "SINGLE_OPTIONS", "MULTIPLE_OPTIONS", "CHECKBOX", "PHONE"].map((t) => [t, fromGhlType(t)]),
    ),
  ).toEqual({
    TEXT: "text",
    LARGE_TEXT: "text",
    NUMERICAL: "number",
    FLOAT: "number",
    MONETORY: "money",
    DATE: "date",
    SINGLE_OPTIONS: "dropdown",
    MULTIPLE_OPTIONS: "multi-select",
    CHECKBOX: "multi-select",
    PHONE: "phone",
  });
  for (const other of ["TIME", "FILE_UPLOAD", "RADIO", "", "constructor", "__proto__"]) expect(fromGhlType(other)).toBe("text");
  expect(toGhlType("constructor")).toBe("TEXT");
});
