// Grant intelligence Task 11 (spec §4.3.1, §9.3, §11; rulings T11-h, T11-i; F3): the Documents tab's rules, pure. linkRefusal is
// grant_document_link's refusal rule for an existing vault document, said in TypeScript, so the picker never offers one the database
// refuses; documentView says each linked document's real state, and never calls a file clean or scanned.
import { describe, expect, test } from "vitest";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { AI_OFF_WORDS, JOB_OFF_WORDS } from "@/lib/ai/activity-words";
import { DOC_KIND_LABELS, type DocumentRecord, documentView, GRANT_DOC_KINDS, type LinkCandidate, linkRefusal, offerable } from "@/lib/grants/documents";

const X = 10;
const Y = 20;
const doc = (over: Partial<LinkCandidate> = {}): LinkCandidate => ({
  id: 1, class: "business_document", status: "stored", mime: "application/pdf", company_id: null, contact_company: X, deal_company: null, ...over,
});

test("the kinds are the spec's, each with its words", () => {
  expect(GRANT_DOC_KINDS).toEqual(["business_plan", "financial_statement", "project_budget", "registration", "past_application", "reviewer_feedback", "award_notice",
    "impact_report", "support_letter", "other"]);
  expect(DOC_KIND_LABELS.business_plan).toBe("Business plan");
  expect(DOC_KIND_LABELS.reviewer_feedback).toBe("Reviewer comments"); // Phase 3 Task 39
  expect(Object.keys(DOC_KIND_LABELS)).toEqual([...GRANT_DOC_KINDS, "platform_export"]); // Phase 5 bridge B4: named, never an upload kind
  expect(DOC_KIND_LABELS.platform_export).toBe("Client package"); // fix round 1 (M11): true for a released and an unreleased one
});

describe("linkRefusal is grant_document_link's rule (R1, T2-a)", () => {
  test.each([
    ["X's contact", doc(), null],
    ["X's deal with no contact", doc({ contact_company: null, deal_company: X }), null],
    ["bound to X already", doc({ company_id: X, contact_company: null }), null],
    ["Y's contact", doc({ contact_company: Y }), "company"],
    ["X's contact on Y's deal", doc({ deal_company: Y }), "company"],
    ["bound to Y, on X's contact", doc({ company_id: Y }), "company"],
    ["no company at all (no contact, no deal, or a contact with no company)", doc({ contact_company: null }), "company"],
    ["X's identity document", doc({ class: "identity" }), "class"],
    ["X's credit report", doc({ class: "credit_report" }), "class"],
    ["a credit repair contract", doc({ class: "croa_document" }), "class"],
    ["a dispute letter", doc({ class: "dispute_letter" }), "class"],
    ["a consent record", doc({ class: "consent_record" }), "class"],
    ["X's disposed document", doc({ status: "disposed" }), "disposed"],
  ] as const)("%s", (_, candidate, refusal) => {
    expect(linkRefusal(candidate, X)).toBe(refusal);
  });

  test("the company is checked before the class, as the database does (GR001 first)", () => {
    expect(linkRefusal(doc({ class: "identity", contact_company: Y }), X)).toBe("company");
  });

  test("the picker offers only what the database takes, stored, a PDF or a DOCX the facts can be read from, and not linked yet", () => {
    expect(offerable(doc(), X, new Set())).toBe(true);
    expect(offerable(doc({ mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }), X, new Set())).toBe(true);
    expect(offerable(doc({ contact_company: Y }), X, new Set())).toBe(false);
    expect(offerable(doc({ class: "identity" }), X, new Set())).toBe(false);
    expect(offerable(doc({ status: "pending" }), X, new Set())).toBe(false);
    expect(offerable(doc({ mime: "image/jpeg" }), X, new Set())).toBe(false);
    expect(offerable(doc(), X, new Set([1]))).toBe(false);
  });
});

const record = (over: Partial<DocumentRecord> = {}): DocumentRecord => ({
  id: 5, vault_document_id: 50, kind: "business_plan", text_status: "pending", scan_status: "unscanned", unscanned_ack_at: null, pages: null,
  created_at: "2026-11-14T15:00:00Z", file_name: "grant-evidence-1.pdf", vault_status: "stored", facts: 0, consent: null, last_code: null, ...over,
});
const view = (over: Partial<DocumentRecord> = {}, policy: "ask" | "block" | "allow" = "ask", archived = false) =>
  documentView(record(over), { policy, archived, timeZone: "America/Chicago", applications: new Map([[7, "Rural Business Grant"]]) });

// Phase 3 Task 39 (spec §4.8; ruling T39-g)
describe("reviewer comments are kept, not read; they and past applications take the client's signed permission", () => {
  const consent = { id: 3, scope: "future_applications", application_id: null, signer_name: "Dana Lee", signer_role: "Owner", signed_on: "2026-11-02" } as const;

  test("reviewer comments: Kept, not read, with no reading control, and the prompt for the permission", () => {
    for (const text_status of ["pending", "awaiting_ack", "failed", "no_text", "blocked"] as const) {
      for (const policy of ["ask", "block", "allow"] as const) {
        expect(view({ kind: "reviewer_feedback", text_status }, policy)).toMatchObject({
          kind: "Reviewer comments", status: { words: "Kept, not read" }, detail: "Reviewer comments are stored here. Nothing is read from them.",
          actions: ["record_consent"], canOpen: true, consent: { kind: "reviewer_feedback", recorded: null },
        });
      }
    }
    expect(view({ kind: "reviewer_feedback" }).scan).toEqual({ words: "Not scanned for malware", tone: "warning" }); // F3 still says it
  });

  test("a recorded permission in plain words with Revoke permission; one application by its grant", () => {
    expect(view({ kind: "past_application", consent })).toMatchObject({
      status: { words: "Not read yet" }, actions: ["read_anyway", "revoke_consent"],
      consent: { kind: "past_application", recorded: { id: 3, words: "Permission recorded for future applications. Signed by Dana Lee (Owner) on Nov 2, 2026." } },
    });
    expect(view({ kind: "reviewer_feedback", consent: { ...consent, scope: "this_application", application_id: 7 } }).consent?.recorded?.words).toBe(
      "Permission recorded for Rural Business Grant only. Signed by Dana Lee (Owner) on Nov 2, 2026.");
  });

  test("no other kind takes one; an archived workspace shows the permission and offers no change; a disposed document shows none", () => {
    expect(view()).toMatchObject({ consent: null, actions: ["read_anyway"] });
    expect(view({ kind: "past_application", consent }, "ask", true)).toMatchObject({ actions: [], consent: { recorded: { id: 3 } } });
    expect(view({ kind: "reviewer_feedback" }, "ask", true).actions).toEqual([]);
    expect(view({ kind: "past_application", vault_status: "disposed", consent })).toMatchObject({ consent: null, actions: [] });
  });
});

describe("documentView says the real state (T11-i)", () => {
  test("a new upload under ask: not scanned for malware, waiting for Read it anyway", () => {
    expect(view()).toMatchObject({
      name: "grant-evidence-1.pdf", kind: "Business plan", added: "Added Nov 14, 2026",
      scan: { words: "Not scanned for malware", tone: "warning" },
      status: { words: "Not read yet" }, actions: ["read_anyway"], canOpen: true,
    });
  });

  test("Read it anyway is offered only under ask, before anyone chose it", () => {
    expect(view({ unscanned_ack_at: "2026-11-14T15:01:00Z" }).actions).not.toContain("read_anyway");
    expect(view({}, "allow").actions).toEqual([]);
    expect(view({}, "allow").status.words).toBe("Reading");
  });

  test("under block: blocked in GR010's words, with nothing to do", () => {
    for (const text_status of ["pending", "awaiting_ack", "blocked"] as const) {
      expect(view({ text_status }, "block")).toMatchObject({ status: { words: "Blocked" }, detail: CODE_MESSAGES.GR010, actions: [] });
    }
  });

  test("read: N facts found, still not scanned for malware, with the review link", () => {
    expect(view({ text_status: "read", facts: 4, unscanned_ack_at: "2026-11-14T15:01:00Z" })).toMatchObject({
      scan: { words: "Not scanned for malware" }, status: { words: "4 facts found", tone: "success" }, actions: ["review"],
    });
    expect(view({ text_status: "read", facts: 1 }).status.words).toBe("1 fact found");
    expect(view({ text_status: "read", facts: 0 })).toMatchObject({ status: { words: "No facts found" }, actions: [] });
  });

  test("could not read, and no readable text, offer Try again; too long does not", () => {
    const acked = { unscanned_ack_at: "2026-11-14T15:01:00Z" };
    expect(view({ text_status: "failed", ...acked })).toMatchObject({ status: { words: "Could not read", tone: "danger" }, actions: ["retry"] });
    expect(view({ text_status: "no_text", ...acked })).toMatchObject({ status: { words: "No readable text" }, actions: ["retry"] });
    expect(view({ text_status: "too_large", ...acked })).toMatchObject({ status: { words: "Too long to read" }, actions: [] });
    // under ask with no choice made, Try again needs Read it anyway first (GR009), so both are offered
    expect(view({ text_status: "failed" }).actions).toEqual(["read_anyway", "retry"]);
  });

  // FR-5 fix round 1 (fr5-review.md F-6), fix round 2 (re-review N-1, ruling FR-bb): a read stopped by AI off, or its Grants job off, says
  // which switch and still offers Try again: the row cannot tell that the switch is back on, and a retry while it is off fails with the same words
  test("a read stopped by AI off names the switch and still offers Try again", () => {
    const acked = { unscanned_ack_at: "2026-11-14T15:01:00Z", text_status: "failed" as const };
    expect(view({ ...acked, last_code: "AI_OFF" })).toMatchObject({ status: { words: "Could not read" }, detail: AI_OFF_WORDS, actions: ["retry"] });
    expect(view({ ...acked, last_code: "AI_JOB_OFF_GRANTS" })).toMatchObject({ detail: JOB_OFF_WORDS.AI_JOB_OFF_GRANTS, actions: ["retry"] });
    expect(view({ ...acked, last_code: "AI_REFUSED" })).toMatchObject({ detail: "Try again, or enter its facts by hand.", actions: ["retry"] });
    expect(AI_OFF_WORDS).toBe(CODE_MESSAGES.AI001); // one sentence for the panel and every other screen
  });

  test("waiting with the choice made (the click a finishing job missed) offers Try again", () => {
    expect(view({ text_status: "awaiting_ack", unscanned_ack_at: "2026-11-14T15:01:00Z" })).toMatchObject({ status: { words: "Reading" }, actions: ["retry"] });
    expect(view({ text_status: "pending", unscanned_ack_at: "2026-11-14T15:01:00Z" }).actions).toEqual([]);
  });

  test("blocked under an earlier rule that has changed: Try again reads it now", () => {
    expect(view({ text_status: "blocked" }, "allow")).toMatchObject({ status: { words: "Blocked" }, actions: ["retry"] });
    expect(view({ text_status: "blocked" }, "ask").actions).toEqual(["read_anyway", "retry"]);
  });

  test("infected or a failed check: blocked, never read, never opened, whatever the rule", () => {
    for (const scan_status of ["infected", "scan_failed"] as const) {
      for (const policy of ["ask", "block", "allow"] as const) {
        const v = view({ scan_status, text_status: "blocked" }, policy);
        expect(v).toMatchObject({ scan: { tone: "danger" }, status: { words: "Blocked" }, actions: [], canOpen: false });
        expect(v.detail).toBe("It is never read or opened.");
      }
    }
  });

  test("a file the scanner found clean shows no malware line; an upload that never arrived and a disposed one cannot be opened", () => {
    expect(view({ scan_status: "clean", text_status: "read", facts: 2 }).scan).toBeNull();
    expect(view({ vault_status: "pending" })).toMatchObject({ status: { words: "Upload not finished" }, actions: [], canOpen: false });
    expect(view({ vault_status: "disposed", text_status: "read", facts: 2 })).toMatchObject({ status: { words: "Disposed of" }, actions: [], canOpen: false });
  });

  test("an archived workspace offers no action but the review link", () => {
    expect(view({}, "ask", true).actions).toEqual([]);
    expect(view({ text_status: "failed" }, "ask", true).actions).toEqual([]);
    expect(view({ text_status: "read", facts: 3 }, "ask", true).actions).toEqual(["review"]);
  });

  test("F3: no state ever says clean or scanned (only not scanned)", () => {
    for (const scan_status of ["unscanned", "clean", "infected", "scan_failed"] as const) {
      for (const text_status of ["pending", "awaiting_ack", "blocked", "read", "no_text", "too_large", "failed"] as const) {
        for (const policy of ["ask", "block", "allow"] as const) {
          for (const vault_status of ["pending", "stored", "disposed"]) {
            const words = JSON.stringify(view({ scan_status, text_status, vault_status, facts: 2 }, policy));
            expect(words.replace(/not (been )?scanned/gi, "")).not.toMatch(/scanned|clean/i);
          }
        }
      }
    }
  });
});
