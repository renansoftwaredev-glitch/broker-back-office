import { expect, test } from "vitest";
import { dialE164, missingWords, pickNumber, spokenNumber } from "@/lib/calls/words";

// Task R4b-4 (Rulings EN344, EN345): the top bar's dialer reads a typed number (US and Canada only, never letters); every Call button and
// the dialer say what is missing in the same words; and the number a call or a new conversation goes from when nothing else picks one is
// the client's default.

test("a typed number in any common US way is one E.164 number", () => {
  for (const typed of ["(484) 555-0123", "484-555-0123", "484.555.0123", "4845550123", "484 555 0123", "+1 484 555 0123", "1 (484) 555-0123", "+14845550123", " 484-555-0123 "]) {
    expect(dialE164(typed), typed).toBe("+14845550123");
  }
});

test("letters, short or long numbers, other countries and impossible area codes are refused", () => {
  for (const typed of ["1-800-FLOWERS", "484-555-012a", "484555012", "48455501234", "+44 20 7946 0958", "(184) 555-0123", "(484) 155-0123", "", "   ", "+", "484 555 0123 ext 5", "2+4845550123"]) {
    expect(dialE164(typed), typed).toBeNull();
  }
});

test("a number is said as people write it", () => {
  expect(spokenNumber("+14845550123")).toBe("(484) 555-0123");
  expect(spokenNumber("+442079460958")).toBe("+442079460958");
});

test("what is missing, in the same words everywhere: the number (owners and admins get the link), the cell; nothing when ready", () => {
  const ready = { demo: false, ways: [] as ("browser" | "phone")[] };
  expect(missingWords({ ...ready, missing: null }, true)).toBeNull();
  expect(missingWords({ ...ready, missing: "number" }, true)).toEqual({
    words: "Calls need a phone number on this business.",
    link: { slug: "phone-numbers", text: "Connect a phone number in Settings, Phone numbers" },
  });
  expect(missingWords({ ...ready, missing: "number" }, false)).toEqual({ words: "Calls need a phone number on this business. Ask an owner to connect a phone number.", link: null });
  for (const admin of [true, false]) {
    expect(missingWords({ ...ready, missing: "cell" }, admin)).toEqual({
      words: "To call by your phone, we ring your cell first.",
      link: { slug: "my-calls", text: "Add your cell in Settings, My calls" },
    });
  }
});

test("the number a call goes from: the one the contact last texted with, else the client's default, else the first", () => {
  const numbers = [
    { id: 1, e164: "+13125550101", is_default: false },
    { id: 2, e164: "+13125550102", is_default: true },
    { id: 3, e164: "+13125550103", is_default: false },
  ];
  expect(pickNumber(numbers, "+13125550103")?.id).toBe(3);
  expect(pickNumber(numbers, null)?.id).toBe(2);
  expect(pickNumber(numbers, "+19995550100")?.id).toBe(2); // a number no longer the client's
  expect(pickNumber(numbers.map((n) => ({ ...n, is_default: false })), null)?.id).toBe(1);
  expect(pickNumber([], null)).toBeNull();
});
