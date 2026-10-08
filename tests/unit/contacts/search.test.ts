import { describe, expect, it } from "vitest";
import { contactSearchFilter } from "@/lib/contacts/search";

describe("contactSearchFilter", () => {
  it("is null for blank text", () => {
    expect(contactSearchFilter("")).toBeNull();
    expect(contactSearchFilter('  "\\ ')).toBeNull();
  });

  it("searches name, email and phone with the text double-quoted", () => {
    expect(contactSearchFilter("rivera")).toBe(
      'first_name.ilike."%rivera%",last_name.ilike."%rivera%",email.ilike."%rivera%",phone.ilike."%rivera%"',
    );
  });

  it("keeps commas and parentheses inside the quotes, so they cannot add conditions", () => {
    const filter = contactSearchFilter("x),id.gt.0,(y")!;
    expect(filter).toContain('email.ilike."%x),id.gt.0,(y%"');
    // every condition is column.ilike."..." or the and(...) pair; nothing sits outside the quotes
    expect(filter.replace(/"[^"]*"/g, '""')).toMatch(/^(\w+\.ilike\.""|and\(\w+\.ilike\.""\)|,)+$/);
  });

  it("drops quotes and backslashes", () => {
    expect(contactSearchFilter('a"b\\c')).toContain('email.ilike."%abc%"');
  });

  it("also matches the digits of a formatted phone number against the stored number", () => {
    expect(contactSearchFilter("(212) 456")).toContain('phone.ilike."%212456%"');
    expect(contactSearchFilter("2124567890")!.match(/phone\.ilike/g)).toHaveLength(1);
  });

  it("matches 'first last' as first name and last name", () => {
    expect(contactSearchFilter("pat riv")).toContain('and(first_name.ilike."%pat%",last_name.ilike."%riv%")');
  });
});
