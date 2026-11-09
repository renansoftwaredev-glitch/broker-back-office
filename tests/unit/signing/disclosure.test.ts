import { expect, test } from "vitest";
import { claimProblems } from "@/lib/funding/claims";
import { CONSENT_LINE, DISCLOSURE_VERSION, disclosureSha256, disclosureText, EXCLUDED_KINDS, PORTAL_DISCLOSURE_VERSION, portalDisclosureText } from "@/lib/signing/disclosure";

const business = { name: "Bright Plumbing", replyTo: "office@bright.example" };

test("the disclosure covers paper, withdrawal and its fee, scope, how to withdraw and update the email, paper copy fee, and what you need", () => {
  const lines = disclosureText(business);
  expect(lines).toHaveLength(6);
  const [paper, withdraw, scope, contact, copy, needs] = lines as [string, string, string, string, string, string];
  expect(paper).toMatch(/paper/i);
  expect(withdraw).toMatch(/Ask for paper instead/);
  expect(withdraw).toMatch(/no fee/i);
  expect(withdraw).toMatch(/Bright Plumbing/);
  expect(withdraw).toMatch(/link will stop working/i);
  expect(withdraw).toContain("Declining stops this document for everyone who signs it.");
  expect(scope).toMatch(/this document only/i);
  expect(contact).toMatch(/office@bright\.example/);
  expect(contact).toMatch(/email address/i);
  expect(copy).toMatch(/free of charge/i);
  expect(needs).toMatch(/browser/i);
  expect(needs).toMatch(/PDF/);
  expect(CONSENT_LINE).toBe("I agree to use electronic records and signatures for this document, and I could open and read it above.");
  // without a reply address the page still says how to reach the business
  expect(disclosureText({ name: "Bright Plumbing", replyTo: "" })[3]).toMatch(/reply to the email/i);
});

// The text a signer agreed to is kept by its hash and version. Any change to the wording changes this hash: give it a new
// DISCLOSURE_VERSION (§7001(c)(1)(D)), then update the pinned hash here.
// Task 85a: version 2 says a decline stops the document for everyone who signs it (row 21).
test("version 2 says a decline stops the document for everyone", () => {
  expect(DISCLOSURE_VERSION).toBe(2);
  expect(disclosureText(business)[1]).toMatch(/Declining stops this document for everyone who signs it\.$/);
});

test("changing the text needs a new version", () => {
  expect(DISCLOSURE_VERSION).toBe(2);
  const hash = disclosureSha256(disclosureText({ name: "{business}", replyTo: "{replyTo}" }));
  expect(hash).toMatch(/^[0-9a-f]{64}$/);
  expect(hash).toBe(PINNED_V2);
  expect(disclosureSha256(disclosureText(business))).not.toBe(hash);
});

test("the exclusions list names a notary or witness", () => {
  expect(EXCLUDED_KINDS).toContain("needs a notary or witness");
  expect(EXCLUDED_KINDS).toContain("power of attorney");
  expect(EXCLUDED_KINDS.some((k) => /negotiable instrument/.test(k))).toBe(true);
  expect(EXCLUDED_KINDS.some((k) => /will/.test(k))).toBe(true);
});

const PINNED_V2 = "f1aa735b9976c63af5e22634f2af33f0bc2d1f8dcad31b281ada54416a14be2c";

// C448 (Task F1-2f, EN707): the portal's step 5 has no "Ask for paper instead" and no signer link to stop, so portal signing has its own
// version, whose words say what the portal offers: ask the business by email or phone (named in the text) for paper before signing, to
// withdraw or change the email, and for a paper copy after; the same meaning as version 2 for paper, its fee, the scope and what you need.
const portal = { name: "Bright Plumbing", email: "office@bright.example", phone: "(407) 555-0100" };

test("C448: the portal's disclosure says how to ask for paper, withdraw and get a copy by the business's email and phone; no control the portal lacks", () => {
  const lines = portalDisclosureText(portal);
  expect(lines).toHaveLength(6);
  const [paper, before, scope, contact, copy, needs] = lines as [string, string, string, string, string, string];
  expect(paper).toBe("You can have this application on paper instead of signing it electronically.");
  expect(before).toBe(
    "You can change your mind at any time before you sign: do not sign here, and email office@bright.example or call (407) 555-0100 to ask for paper instead. There is no fee. Bright Plumbing will then send you the application on paper.",
  );
  expect(scope).toBe("Your agreement covers this application only.");
  expect(contact).toBe("To withdraw your agreement or to change the email address Bright Plumbing has for you, email office@bright.example or call (407) 555-0100.");
  expect(copy).toBe(
    "After you sign, Bright Plumbing will give you a paper copy of the signed application free of charge if you ask for one: email office@bright.example or call (407) 555-0100.",
  );
  expect(needs).toBe("You need a device with a current web browser, access to the email address Bright Plumbing has for you, and a way to open and save PDF files.");
  // nothing the portal does not offer: no button, no link that stops, no other signer
  expect(lines.join(" ")).not.toMatch(/"Ask for paper instead"|link will stop working|Declining|everyone who signs/i);
  expect(claimProblems(lines.join("\n"))).toEqual([]);
});

test("C448: with only an email or only a phone the text names that one", () => {
  expect(portalDisclosureText({ ...portal, phone: "" })[3]).toBe("To withdraw your agreement or to change the email address Bright Plumbing has for you, email office@bright.example.");
  expect(portalDisclosureText({ ...portal, email: " " })[1]).toMatch(/do not sign here, and call \(407\) 555-0100 to ask for paper instead\./);
});

// Fix round 1 (EN725, review M2): a portal link can come by staff's Copy link, by any channel, so with no email and no phone the text names
// no channel that may not exist: the applicant reaches the business the way the link reached them
test("M2: with neither an email nor a phone the text says to reach the business the same way the link came, and claims no email", () => {
  const lines = portalDisclosureText({ ...portal, email: "", phone: " " });
  expect(lines[1]).toBe(
    "You can change your mind at any time before you sign: do not sign here, and contact Bright Plumbing the same way you got this link to ask for paper instead. There is no fee. Bright Plumbing will then send you the application on paper.",
  );
  expect(lines[3]).toBe("To withdraw your agreement or to change the email address Bright Plumbing has for you, contact Bright Plumbing the same way you got this link.");
  expect(lines[4]).toMatch(/if you ask for one: contact Bright Plumbing the same way you got this link\.$/);
  expect(lines.join(" ")).not.toMatch(/the email that brought you/);
  expect(claimProblems(lines.join("\n"))).toEqual([]);
});

// Version numbers are shared by the two texts, so a recorded version names one text: the portal's is 3, and the next change to either takes 4.
test("C448: the portal's text is version 3, pinned by its hash; version 2 is unchanged", () => {
  expect(PORTAL_DISCLOSURE_VERSION).toBe(3);
  expect(PORTAL_DISCLOSURE_VERSION).not.toBe(DISCLOSURE_VERSION);
  expect(disclosureSha256(portalDisclosureText({ name: "{business}", email: "{email}", phone: "{phone}" }))).toBe(PINNED_V3);
  expect(disclosureSha256(disclosureText({ name: "{business}", replyTo: "{replyTo}" }))).toBe(PINNED_V2);
});

const PINNED_V3 = "1fd3a8601c865e7b2a6a2507768a604ff4041b63f6f488e69f5ce1268b46e9fc";
