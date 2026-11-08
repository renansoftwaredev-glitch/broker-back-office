import { expect, test } from "vitest";
import { footerPreview, FOOTER_WARNING } from "@/components/funding/footer-preview";
import { claimProblems } from "@/lib/funding/claims";
import { fundingFooter } from "@/lib/funding/footer";

// F1-7 (funding spec §9, I7, ruling EN660): Broker profile's footer line as typed is the line the emails will send once saved (the same
// fundingFooter), and the warning shows exactly while there is no address.

const client = { name: "Brightline Funding", locationPhone: "+14075550199" };
const typed = { legal_name: "Brightline Funding LLC", dba: "Brightline", address: "100 Example St\nOrlando, FL 32801", phone: "(407) 555-0100" };

test("the preview is fundingFooter over the typed fields, the phone read as the save stores it", () => {
  expect(footerPreview(typed, client)).toBe(
    fundingFooter({ clientName: client.name, legalName: typed.legal_name, dba: typed.dba, address: typed.address, phone: "+14075550100", locationPhone: client.locationPhone }),
  );
  expect(footerPreview(typed, client)).toBe("Brightline, a trade name of Brightline Funding LLC · 100 Example St, Orlando, FL 32801 · (407) 555-0100");
});

test("with no phone typed the location's phone is used, as in the emails", () =>
  expect(footerPreview({ ...typed, phone: " " }, client)).toBe("Brightline, a trade name of Brightline Funding LLC · 100 Example St, Orlando, FL 32801 · (407) 555-0199"));

test("no address: no line, so the warning shows; a missing phone alone never warns", () => {
  expect(footerPreview({ ...typed, address: " \n " }, client)).toBeNull();
  expect(footerPreview({ ...typed, phone: "" }, { ...client, locationPhone: null })).not.toBeNull();
});

test("the warning says I7's rule in plain words, never the older 'will not go until' sentence", () => {
  // fix round 1 (EN672 M8): no line shows while the warning does, so it names the footer line
  expect(FOOTER_WARNING).toBe("Add the business address: until then, funding marketing emails will not go, and other funding emails go without a footer line.");
  expect(FOOTER_WARNING).not.toMatch(/will not go until/i);
  expect(claimProblems(FOOTER_WARNING)).toEqual([]);
});
