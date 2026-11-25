import { describe, expect, it } from "vitest";
import { claimProblems, TOOL_WORDS, vendorProblem } from "@/lib/funding/claims";
import { APPROVAL_STATEMENT_VERSION, approvalStatement, clientFingerprint } from "@/lib/grants/ops/approval";

// Spec §5.5: the fixed approval words (p5-approval-1), shown on the page, used as the e-signature text and printed as the form to sign.
const FINGERPRINT = "0123456789abcdef".repeat(4);
const input = {
  versionNo: 3,
  funder: "U.S. Department of Agriculture",
  grantTitle: "Rural Business Development Grant",
  fileName: "application-final-3.pdf",
  pages: 24,
  fingerprint: FINGERPRINT,
  company: "Xylo Farms LLC",
  agencyName: "Trifecta Automation",
};

describe("approvalStatement", () => {
  it("is the spec's words with every placeholder filled", () => {
    expect(approvalStatement(input)).toBe(
      'I have read version 3 of our application to U.S. Department of Agriculture for "Rural Business Development Grant" (file ' +
        "application-final-3.pdf, 24 pages, fingerprint 0123456789ab). I approve it for submission on behalf of Xylo Farms LLC. I am " +
        "authorized to approve it. To the best of my knowledge the information in it is true. I understand that Trifecta Automation helps " +
        "prepare the application, does not submit or certify it for us, and does not promise any result.",
    );
    expect(approvalStatement(input)).not.toMatch(/[{}]/);
  });

  it("says the agency neither submits nor certifies, and promises no result", () => {
    const words = approvalStatement(input);
    expect(words).toContain("does not submit or certify it for us");
    expect(words).toContain("does not promise any result");
  });

  it("holds no promise, odds or tool word (the house claims check, TOOL_WORDS and the vendor list)", () => {
    const words = approvalStatement(input);
    expect(claimProblems(words)).toEqual([]);
    expect(vendorProblem(words)).toBe(false);
    for (const tool of TOOL_WORDS) expect(words.toLowerCase().split(/[^a-z.]+/), tool).not.toContain(tool.toLowerCase());
    // no house list covers odds words yet (ruling: an award count is never a rate or a chance)
    expect(words).not.toMatch(/\b(odds|chances?|likel\w*|probab\w*|rates?|guarant\w*|ensure\w*|will be (?:funded|awarded|approved))\b/i);
  });

  // bridge B4: a released client package is several files, with no page count to name
  it("names a released client package without a page count", () => {
    const words = approvalStatement({ ...input, fileName: "Rural-grant-client-package-v1.zip", pages: null });
    expect(words).toContain("(client package Rural-grant-client-package-v1.zip, fingerprint 0123456789ab)");
    expect(words).not.toContain("pages");
    expect(words).not.toContain("null");
  });

  it("shows only the first 12 characters of the fingerprint", () => {
    expect(approvalStatement(input)).toContain("fingerprint 0123456789ab)");
    expect(approvalStatement(input)).not.toContain(FINGERPRINT.slice(0, 13));
  });

  it("throws for a fingerprint that is not 64 hex characters", () => {
    expect(() => approvalStatement({ ...input, fingerprint: FINGERPRINT.slice(0, 63) })).toThrow();
    expect(() => approvalStatement({ ...input, fingerprint: "" })).toThrow();
    expect(() => approvalStatement({ ...input, fingerprint: `${FINGERPRINT.slice(0, 63)}g` })).toThrow();
  });

  // fix round 1 (S M-4): the client holds the ZIP they downloaded, whose hash is the export's content_hash, never the sealed vault object's
  it("the fingerprint is that of the file the client holds", () => {
    const stored = "a".repeat(64);
    expect(clientFingerprint({ fingerprint: stored, grant_exports: { content_hash: FINGERPRINT } })).toBe(FINGERPRINT);
    expect(clientFingerprint({ fingerprint: stored, grant_exports: [{ content_hash: FINGERPRINT }] })).toBe(FINGERPRINT);
    expect(clientFingerprint({ fingerprint: stored, grant_exports: null })).toBe(stored); // an uploaded file's own
    expect(clientFingerprint({ fingerprint: null, grant_exports: { content_hash: FINGERPRINT } })).toBeNull(); // its stored file is not checked yet
  });

  it("is version p5-approval-1", () => expect(APPROVAL_STATEMENT_VERSION).toBe("p5-approval-1"));
});
