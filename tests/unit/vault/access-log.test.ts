import { expect, test } from "vitest";
import { claimProblems } from "@/lib/funding/claims";
import { ACCESS_WORDS, accessLogRows, type AccessLogRow } from "@/lib/vault/access-log";
import { vaultActor } from "@/lib/vault/files";

// The vault access log screen (Funding Task 36, FR58): each row in words. Who: a member's email, "Client link" for the document link,
// "Former team member" for anyone no longer on the team (or with no email), never blank. What: the item's class in plain words and its
// number, never a file name or a value. Then the action (a refusal with why) and the reason given.
const ME = "11111111-1111-1111-1111-111111111111";
const GONE = "99999999-9999-9999-9999-999999999999";
const BLANK = "77777777-7777-7777-7777-777777777777";
const emails = new Map([
  [ME, "owner@example.com"],
  [BLANK, ""], // a team member whose email could not be read
]);
const row = (r: Partial<AccessLogRow>): AccessLogRow => ({
  id: 1,
  created_at: "2026-10-10T15:04:00Z",
  user_id: ME,
  action: "download",
  reason: "review",
  reason_text: null,
  refusal: null,
  item_kind: "document",
  item_class: "bank_statement",
  item_number: 2,
  deal_name: "Bakery expansion",
  contact_name: "Robin Vault",
  source: null,
  ...r,
});
const words = (r: Partial<AccessLogRow>) => accessLogRows([row(r)], emails, "America/Chicago")[0]!;

test("who: a member's email, the client link, a former team member, never blank", () => {
  expect(vaultActor(ME, emails)).toBe("owner@example.com");
  expect(vaultActor(null, emails)).toBe("Client link");
  expect(vaultActor(GONE, emails)).toBe("Former team member");
  expect(vaultActor(BLANK, emails)).toBe("Former team member"); // || not ??: an empty email is no name
  expect(words({}).who).toBe("owner@example.com");
  expect(words({ user_id: null }).who).toBe("Client link");
  expect(words({ user_id: BLANK }).who).toBe("Former team member");
  expect(words({ user_id: null, action: "dispose", reason: null }).who).toBe("System"); // the retention schedule, not the client
});

test("who: a partner's taxpayer ID from the partner portal says so, not the client link (Task 92 C48)", () => {
  expect(words({ user_id: null, action: "upload", item_kind: "value", item_class: "ein", source: "partner_portal" }).who).toBe("Partner portal");
  expect(words({ user_id: null, action: "replace", item_kind: "value", item_class: "ssn", source: "partner_portal" }).who).toBe("Partner portal");
  // fix round 1 (I1): the partner typed the number already on file
  expect(words({ user_id: null, action: "confirm", item_kind: "value", item_class: "ssn", source: "partner_portal" }).action).toBe("Confirmed as the partner's");
});

test("what: the class or kind in plain words and its number; an item no longer on file says so", () => {
  expect(words({}).what).toBe("Bank statement 2");
  expect(words({ item_class: "tax_return", item_number: 1 }).what).toBe("Tax return 1");
  expect(words({ item_kind: "value", item_class: "ssn", item_number: 3 }).what).toBe("SSN 3");
  expect(words({ item_class: null, item_number: null }).what).toBe(ACCESS_WORDS.documentGone);
  expect(words({ item_kind: "value", item_class: null, item_number: null }).what).toBe(ACCESS_WORDS.valueGone);
  expect(words({ item_class: "not_a_class", item_number: 4 }).what).toBe("Document 4"); // a class this screen does not know
});

test("the action in words, a refusal with why, and the reason given", () => {
  expect(words({}).action).toBe("Downloaded");
  expect(words({ action: "view" }).action).toBe("Opened");
  expect(words({ action: "reveal", item_kind: "value", item_class: "ssn" }).action).toBe("Revealed");
  expect(words({ action: "dispose" }).action).toBe("Disposed of");
  expect(words({ action: "failed_attempt", refusal: "STEP_UP", reason: null }).action).toBe("Refused: the authenticator code was needed"); // C490: once per sign-in
  expect(words({ action: "failed_attempt", refusal: "NO_ACCESS", reason: null }).action).toBe("Refused: no vault access");
  expect(words({ action: "something_new" }).action).toBe("something_new"); // a later action shows as its code, never blank
  expect(words({}).reason).toBe("Review");
  expect(words({ reason: "submission", reason_text: "Submission to Example Capital (Demo)" }).reason).toBe("Submission to a lender: Submission to Example Capital (Demo)");
  expect(words({ reason: "other", reason_text: "Client asked by phone" }).reason).toBe("Other: Client asked by phone");
  expect(words({ reason: null }).reason).toBe(ACCESS_WORDS.noReason);
  expect(words({}).when).toBe("Oct 10, 2026, 10:04 AM CDT"); // the client's time zone
});

// fix round 1, M1: a document's number restarts per deal or contact, so the row says which one
test("where: the deal for a document on a deal, else the contact, else the business's own records; an item no longer on file says so", () => {
  expect(words({}).where).toBe("Deal: Bakery expansion");
  expect(words({ deal_name: null }).where).toBe("Contact: Robin Vault");
  expect(words({ item_kind: "value", item_class: "ssn", item_number: 1, deal_name: null }).where).toBe("Contact: Robin Vault");
  expect(words({ deal_name: null, contact_name: null }).where).toBe(ACCESS_WORDS.ownRecords);
  expect(words({ item_class: null, item_number: null, deal_name: null, contact_name: null }).where).toBe(ACCESS_WORDS.notOnFile);
});

test("every word the screen adds passes the claims check", () => {
  expect(claimProblems(Object.values(ACCESS_WORDS).join("\n"))).toEqual([]);
});

// Task F1-3b fix round 1 (EN716, M1): the reader's read of a file a person asked for, in plain words that name no AI, tool or vendor
test("a statement read (machine_read) shows in plain words", () => {
  const read = words({ action: "machine_read" });
  expect(read.action).toBe("Statement read");
  expect(read.reason).toBe("Review");
  expect(claimProblems(read.action)).toEqual([]);
});

// Grants Task 7 (spec §7.2 step 2): the extraction job's read of a grant document, for the person who linked it or chose Read it anyway
test("a grant fact extraction's read shows as the system's read with that reason", () => {
  const read = words({ action: "machine_read", reason: "grant_extraction", item_class: "business_document", item_number: 1 });
  expect([read.action, read.reason, read.who]).toEqual(["Read by the system", "Grant fact extraction", "owner@example.com"]);
  expect(claimProblems(`${read.action}\n${read.reason}`)).toEqual([]);
});
