// Grant platform Phase 5 (spec §5.5, D5-3): the fixed words a client approves an exact version with. Shown on the page, used as the
// e-signature text and printed as the form to sign; the row records which version of the words was shown (statement_version).

export const APPROVAL_STATEMENT_VERSION = "p5-approval-1";

export type ApprovalStatementInput = {
  versionNo: number;
  funder: string;
  grantTitle: string;
  fileName: string;
  pages: number | null; // null: a released client package, several files in one (bridge B4)
  fingerprint: string; // the version's SHA-256 hex; the words show its first 12 characters
  company: string;
  agencyName: string;
};

// The statement of APPROVAL_STATEMENT_VERSION, every placeholder filled. Throws for a fingerprint that is not 64 lowercase hex characters: the
// client would approve a file the words cannot name.
export function approvalStatement(v: ApprovalStatementInput): string {
  if (!/^[0-9a-f]{64}$/.test(v.fingerprint)) throw new Error("A version's fingerprint is 64 hex characters");
  return (
    `I have read version ${v.versionNo} of our application to ${v.funder} for "${v.grantTitle}" ` +
    (v.pages === null ? `(client package ${v.fileName}, ` : `(file ${v.fileName}, ${v.pages} pages, `) +
    `fingerprint ${v.fingerprint.slice(0, 12)}). I approve it for submission on behalf of ${v.company}. I am authorized to approve it. ` +
    `To the best of my knowledge the information in it is true. I understand that ${v.agencyName} helps prepare the application, does not ` +
    `submit or certify it for us, and does not promise any result.`
  );
}
