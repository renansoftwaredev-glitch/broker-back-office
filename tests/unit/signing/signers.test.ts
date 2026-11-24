import { expect, test } from "vitest";
import { MAX_SIGNERS, placeToSign, rolesSchema, signerSchema } from "@/lib/signing/signers";

const contact = (position: number, role = "Client") => ({ position, role, signer: "contact" as const });
const outside = (position: number) => ({ position, role: `Partner ${position}`, signer: { name: `Bo ${position}`, email: `bo${position}@example.com` } });
const member = (position: number) => ({ position, role: "Countersigner", signer: { user_id: "11111111-1111-4111-8111-111111111111" } });
const words = (value: unknown) => {
  const parsed = rolesSchema.safeParse(value);
  return parsed.success ? null : parsed.error.issues.map((i) => i.message);
};

test("at most 10 signers, positions without gaps, one contact", () => {
  expect(MAX_SIGNERS).toBe(10);
  expect(words([contact(1), member(2)])).toBeNull();
  expect(words([member(2), contact(1)])).toBeNull(); // the order in the list does not matter, the positions do
  expect(words(Array.from({ length: 10 }, (_, i) => outside(i + 1)))).toBeNull();
  expect(words(Array.from({ length: 11 }, (_, i) => outside(i + 1)))).toEqual(expect.arrayContaining(["Add at most 10 signers"]));
  expect(words([])).toEqual(["Add at least one signer"]);
  expect(words([contact(1), outside(3)])).toEqual(["Number the signers 1, 2, 3 and so on, with no gap"]);
  expect(words([contact(1), outside(1)])).toEqual(["Number the signers 1, 2, 3 and so on, with no gap"]);
  expect(words([contact(1), contact(2, "Client again")])).toEqual(["Only one signer can be the contact"]);
});

test("each signer has a role in words and is the contact, a team member, or a name and an email", () => {
  expect(words([{ ...contact(1), role: " " }])).toEqual(["Give each signer a role, such as Client"]);
  expect(words([{ ...contact(1), role: "x".repeat(61) }])).toEqual(["Use 60 characters or fewer for a role"]);
  expect(words([{ ...contact(1), role: "Client\u0007" }])).toEqual(["Leave out line breaks and special characters"]);
  expect(signerSchema.safeParse("contact").success).toBe(true);
  expect(signerSchema.safeParse({ user_id: "not-a-user" }).success).toBe(false);
  expect(signerSchema.safeParse({ name: "Bo", email: "not an email" }).success).toBe(false);
  expect(signerSchema.safeParse({ name: "", email: "bo@example.com" }).success).toBe(false);
  expect(signerSchema.safeParse({ name: "Bo", email: "bo@example.com", extra: 1 }).success).toBe(false);
  expect(rolesSchema.parse([{ ...outside(1), role: "  Partner  " }])[0]!.role).toBe("Partner");
});

// Task 85a fix round 1 (M3): one person, one place in the order.
test("each person signs once: the same team member or the same address twice is refused", () => {
  expect(words([member(1), { ...member(2), role: "Again" }])).toEqual(["Each person signs once: remove the second Again"]);
  expect(words([outside(1), { position: 2, role: "Partner again", signer: { name: "Bo", email: "BO1@example.com" } }])).toEqual([
    "Each person signs once: remove the second Partner again",
  ]);
});

// QF-5 fix round 2 (R2): why, then the button's own words and the panel's own choice
test("the missing signing box message says who needs a place to sign and how to add one", () => {
  expect(placeToSign(["signer 1 (Client)"])).toBe("Signer 1 (Client) needs a place to sign. Use Add a signing box and choose Signature.");
  expect(placeToSign(["signer 1 (Client)", "signer 2 (Owner)"])).toBe(
    "Signer 1 (Client) and signer 2 (Owner) need a place to sign. Use Add a signing box and choose Signature for each.",
  );
  expect(placeToSign(["signer 1 (Client)", "signer 2 (Owner)", "signer 3 (no role yet)"])).toBe(
    "Signer 1 (Client), signer 2 (Owner) and signer 3 (no role yet) need a place to sign. Use Add a signing box and choose Signature for each.",
  );
});

// ES-2b fix round 1 (security M1): a request's signer a template made from it keeps by name and email: neither the contact it went to nor a
// team member (they are asked to sign every document sent from the template, so the form names each and asks a tick)
test("the signers a template keeps by name and email", async () => {
  const { keptByName } = await import("@/lib/signing/signers");
  expect(keptByName({ contact_id: 7, user_id: null }, 7)).toBe(false); // the contact it went to
  expect(keptByName({ contact_id: null, user_id: "11111111-1111-4111-8111-111111111111" }, 7)).toBe(false); // a team member
  expect(keptByName({ contact_id: null, user_id: null }, 7)).toBe(true); // a name and email
  expect(keptByName({ contact_id: 8, user_id: null }, 7)).toBe(true); // another contact, kept by name and email too
  expect(keptByName({ contact_id: null, user_id: null }, null)).toBe(true);
});
