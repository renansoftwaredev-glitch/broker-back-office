import { expect, test } from "vitest";
import { confirmWords, consentSha, consentTicks, parseReferral, PURPOSES, staffConsentWords, staffReferralStage } from "@/lib/partners/referral-form";

// The referral form's checks (Task 94b; spec §9.2, §9.5): acceptance (1) and (8) on the app side, before the database checks again.
const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};
const good = {
  first_name: " Maria ",
  last_name: "Gonzalez",
  business_name: "Gonzalez Landscaping LLC",
  email: " Maria@Example.com ",
  phone: "(312) 555-0101",
  purpose: "Equipment",
  notes: "Best after 3 PM",
  owner_tick: "on",
  consent_tick: "on",
};

test("a complete referral is checked and tidied: names trimmed, email lower-case, phone +1", () => {
  const parsed = parseReferral(form(good), "form");
  expect(parsed).toEqual({
    ok: true,
    data: { ...good, first_name: "Maria", email: "maria@example.com", phone: "+13125550101", notes: "Best after 3 PM" },
  });
});

test("a missing business name, owner tick or consent is refused with the entries kept (acceptance 1)", () => {
  const parsed = parseReferral(form({ ...good, business_name: "", owner_tick: "", consent_tick: "" }), "form");
  expect(parsed.ok).toBe(false);
  if (parsed.ok) return;
  expect(parsed.state.fields).toEqual({
    business_name: "Enter the business name",
    owner_tick: "Tick this box to say the business is theirs",
    consent_tick: "Tick this box to say they agreed to hear from us",
  });
  expect(parsed.state.values).toMatchObject({ first_name: " Maria ", email: " Maria@Example.com ", notes: "Best after 3 PM", owner_tick: "" });
  expect(parsed.state.error).toBe("Some details need a fix. Look at the fields marked below.");
});

test("notes with an SSN or a card number are refused (acceptance 8); so are a foreign phone, markup in a name and an unknown purpose", () => {
  const fields = (over: Record<string, string>) => {
    const parsed = parseReferral(form({ ...good, ...over }), "form");
    return parsed.ok ? {} : parsed.state.fields;
  };
  expect(fields({ notes: "SSN 123-45-6789" })).toEqual({ notes: "Take out the Social Security, card or account number. Never put one in the notes." });
  expect(fields({ notes: "card 4111 1111 1111 1111" })).toHaveProperty("notes");
  expect(fields({ phone: "+44 20 7946 0958" })).toEqual({ phone: "Enter a 10-digit US phone number" });
  expect(fields({ phone: "555-01" })).toEqual({ phone: "Enter a 10-digit US phone number" });
  expect(fields({ first_name: "<b>Maria</b>" })).toEqual({ first_name: "Use letters, numbers and punctuation only" });
  expect(fields({ purpose: "Personal loan" })).toEqual({ purpose: "Choose what the funds are for" });
  expect(fields({ notes: "x".repeat(1001) })).toEqual({ notes: "Use 1,000 characters or fewer" });
});

test("a name with an SSN or a card number in it is refused too (Task 92 C37)", () => {
  const fields = (over: Record<string, string>) => {
    const parsed = parseReferral(form({ ...good, ...over }), "form");
    return parsed.ok ? {} : parsed.state.fields;
  };
  const words = "Take out the Social Security, card or account number.";
  expect(fields({ business_name: "Acme 123-45-6789 LLC" })).toEqual({ business_name: words });
  expect(fields({ first_name: "Maria 123 45 6789" })).toEqual({ first_name: words });
  expect(fields({ last_name: "4111 1111 1111 1111" })).toEqual({ last_name: words });
  expect(fields({ business_name: "Route 66 Diner 2024" })).toEqual({});
});

test("on the owner's own page the messages speak to the owner", () => {
  const parsed = parseReferral(form({ ...good, first_name: "", owner_tick: "", consent_tick: "" }), "link");
  expect(parsed.ok ? null : parsed.state.fields).toEqual({
    first_name: "Enter your first name",
    owner_tick: "Tick this box to say the business is yours",
    consent_tick: "Tick this box to agree that we may contact you",
  });
});

test("the ticks are our own words: business owners only, email and phone, never texts; the hash is of the exact words", () => {
  const partner = consentTicks("Trifecta Funding", "form");
  const owner = consentTicks("Trifecta Funding", "link");
  for (const t of [partner, owner]) {
    expect(`${t.owner} ${t.consent}`).toMatch(/business/);
    expect(`${t.owner} ${t.consent}`).toMatch(/email and phone/);
    expect(`${t.owner} ${t.consent}`).not.toMatch(/\btext|\bsms\b|credit repair|\bAI\b/i);
  }
  expect(consentSha(partner.owner, partner.consent)).toMatch(/^[0-9a-f]{64}$/);
  expect(consentSha(partner.owner, partner.consent)).not.toBe(consentSha(owner.owner, owner.consent));
  expect(confirmWords("Trifecta Funding", "Gonzalez Landscaping")).toBe("Yes, Trifecta Funding may contact me by email and phone about funding for Gonzalez Landscaping.");
  expect(PURPOSES).not.toContain("Personal");
});

// Task 92-7: what staff read about a referral on the partner's page
test("staff read the deal's stage, a claim's state, and an old portal's credit-repair referral as what it was (C59)", () => {
  const r = { outcome: "created", funded_at: null, purpose: "Equipment", consent_version: "v2", stage: "In Review" };
  expect(staffReferralStage(r)).toBe("Stage: In Review");
  expect(staffReferralStage({ ...r, stage: null })).toBe("No deal");
  expect(staffReferralStage({ ...r, funded_at: "2026-10-01T00:00:00Z" })).toBe("Funded");
  expect(staffReferralStage({ ...r, outcome: "existing_contact" })).toBe("Already a contact: check it on Partners");
  expect(staffReferralStage({ ...r, outcome: "claim_declined" })).toBe("Already a contact: no credit");
  expect(staffReferralStage({ ...r, outcome: "claim_declined", consent_version: "v1", purpose: "Credit repair (old portal)" })).toBe("Credit repair (old portal): no funding deal");
  expect(staffReferralStage({ ...r, consent_version: "v1", purpose: "Credit repair (old portal)", stage: null })).toBe("Credit repair (old portal): no funding deal");
});

test("staff read the owner's confirmation; a fresh one is on its way, an imported one was never asked (C41)", () => {
  const now = Date.parse("2026-10-15T12:00:00Z");
  const r = { outcome: "created", owner_consent_at: null, confirm_sent_at: null, consent_version: "v2", created_at: "2026-10-15T11:59:30Z" };
  expect(staffConsentWords(r, now)).toBe("Sending the confirmation email");
  expect(staffConsentWords({ ...r, created_at: "2026-10-15T11:00:00Z" }, now)).toBe("Confirmation email not sent");
  expect(staffConsentWords({ ...r, confirm_sent_at: "2026-10-15T11:59:40Z" }, now)).toBe("Waiting for the owner to confirm");
  expect(staffConsentWords({ ...r, owner_consent_at: "2026-10-15T11:59:50Z" }, now)).toBe("Owner agreed to be contacted");
  expect(staffConsentWords({ ...r, outcome: "existing_contact" }, now)).toBe("Already a contact: no confirmation asked");
  expect(staffConsentWords({ ...r, consent_version: "v1", created_at: "2025-01-01T00:00:00Z" }, now)).toBe("From the old portal: no confirmation asked");
});
