import { expect, test } from "vitest";
import { tagKey, tagKeys, tagWords } from "@/lib/contacts/tags";

// Task QF-2 (QA-1 C1): a tag typed as words is the pack's key when the words match; a new tag is stored as a key.
const PACK = ["new_lead", "estimate_sent", "do_not_contact", "vip"];

test("a tag typed as words, in any case or with any separator, is the pack's key", () => {
  expect(tagKeys(["Do not contact", "NEW LEAD", "estimate-sent", "  Vip  "], PACK)).toEqual(["do_not_contact", "new_lead", "estimate_sent", "vip"]);
});

test("a new tag is stored as a key; repeats and blanks go, the order stays", () => {
  expect(tagKeys(["Hot buyer", "hot_buyer", "VIP", "e2e-flow", " - "], PACK)).toEqual(["hot_buyer", "vip", "e2e_flow"]);
});

// QF-2 review I3: on an edit the contact's own tags come first, so a stored tag comes back as it is stored
test("the first known tag with the same words wins: the contact's own before the client's options", () => {
  expect(tagKeys(["hot lead"], ["Hot Lead"])).toEqual(["Hot Lead"]);
  expect(tagKeys(["Hot Lead"], ["Hot Lead", "hot_lead"])).toEqual(["Hot Lead"]);
  expect(tagKeys(["hot lead"], ["hot_lead", "Hot Lead"])).toEqual(["hot_lead"]);
});

test("words and keys", () => {
  expect(tagWords("Do_not--contact ")).toBe("do not contact");
  expect(tagKey("  Started a booking ")).toBe("started_a_booking");
});
