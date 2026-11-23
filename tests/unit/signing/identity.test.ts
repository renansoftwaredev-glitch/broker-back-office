import { expect, test } from "vitest";
import { codeHash, demoCode, emailCode, IDENTITY_COOKIE, isAccessCode, maskEmail, normalCode, sessionCookie, sessionFrom } from "@/lib/signing/identity";

// Task ES-2a (item 8): the identity check's pure parts.
test("an access code is 4 to 20 letters or numbers, read without case, spaces or dashes", () => {
  expect(["1234", "Blue-7731", " blue 7731 ", "A".repeat(20)].map(isAccessCode)).toEqual([true, true, true, true]);
  expect(["123", "A".repeat(21), "no+symbols", "", "ÄBCD"].map(isAccessCode)).toEqual([false, false, false, false, false]);
  expect(normalCode(" blue-77 31 ")).toBe("BLUE7731");
});

test("an emailed code is 6 digits", () => {
  for (let i = 0; i < 50; i += 1) expect(emailCode()).toMatch(/^\d{6}$/);
});

test("a code's hash depends on the salt, never on case or spaces", async () => {
  const salt = Buffer.alloc(16, 1);
  const hash = await codeHash("Blue-7731", salt);
  expect(hash).toHaveLength(32);
  expect((await codeHash("blue 7731", salt)).equals(hash)).toBe(true);
  expect((await codeHash("Blue-7731", Buffer.alloc(16, 2))).equals(hash)).toBe(false);
  expect((await codeHash("Blue-7732", salt)).equals(hash)).toBe(false);
});

test("the pass cookie is HttpOnly, SameSite=Lax and scoped to its link; only a well-formed one is read back", () => {
  const value = "a".repeat(43);
  expect(sessionCookie("T".repeat(43), value)).toBe(`${IDENTITY_COOKIE}=${value}; Path=/s/${"T".repeat(43)}; Max-Age=43200; HttpOnly; SameSite=Lax`);
  expect(sessionFrom(`theme=dark; ${IDENTITY_COOKIE}=${value}`)).toBe(value);
  expect(sessionFrom(`${IDENTITY_COOKIE}=short`)).toBeNull();
  expect(sessionFrom(null)).toBeNull();
});

test("the page names the address a code goes to without showing it whole", () => {
  expect(maskEmail("robin@example.com")).toBe("r****@example.com");
  expect(maskEmail("a@b.co")).toBe("a*@b.co");
  expect(maskEmail(null)).toBe("your email address");
});

// ES-2a fix round 3 (D1): the page shows a demo code only when it is 6 digits and the database says the live code is a demo one
test("fix 3 (D1): demoCode gives the cookie's 6 digits only while the state says demo", () => {
  expect(demoCode({ demo: true }, "123456")).toBe("123456");
  expect(demoCode({ demo: true }, "000042")).toBe("000042");
  for (const cookie of ["dddddd", "12345", "1234567", "12345a", "", undefined]) expect(demoCode({ demo: true }, cookie), String(cookie)).toBeNull();
  expect(demoCode({ demo: false }, "123456")).toBeNull();
});
