// Grant intelligence Task 11 (spec §4.3.1, §9.3, §11; rulings T11-h, T11-i; F3): the Documents tab's rules, pure, so the page, the
// actions and the tests share them. linkRefusal is grant_document_link's rule for an existing vault document (every company it names is
// the workspace's, and it names one; never disposed; never a class that is not grant evidence), so the picker offers nothing the database
// refuses. documentView says each linked document's real state in words: a file no scanner checked is "Not scanned for malware", and no
// state ever says clean or scanned.
import { AI_OFF_WORDS, JOB_OFF_WORDS } from "@/lib/ai/activity-words";
import { dayIn, dayWords, plural } from "@/lib/format";
import { GRANT_UPLOAD_TYPES, type VaultClass } from "@/lib/vault/files";
import { PLATFORM_EXPORT_KIND } from "./writer/kinds"; // Phase 4 (Task 24, ruling T22-b)

export const GRANT_DOC_KINDS = [
  "business_plan", "financial_statement", "project_budget", "registration", "past_application", "reviewer_feedback", "award_notice", "impact_report",
  "support_letter", "other",
] as const;
export type GrantDocKind = (typeof GRANT_DOC_KINDS)[number];
export const DOC_KIND_LABELS: Record<GrantDocKind | typeof PLATFORM_EXPORT_KIND, string> = {
  business_plan: "Business plan",
  financial_statement: "Financial statement",
  project_budget: "Project budget",
  registration: "Registration",
  past_application: "Past application",
  reviewer_feedback: "Reviewer comments", // Phase 3 Task 39 (spec §4.8): kept, never read
  award_notice: "Award notice",
  impact_report: "Impact report",
  support_letter: "Support letter",
  other: "Other",
  [PLATFORM_EXPORT_KIND]: "Client package", // Phase 5 bridge B4 (fix round 1, M11: true for a released and an unreleased one): never an upload kind
};

// a person's identity and credit records and the credit repair files never go to a grant workspace (grant_document_link, ruling T2-a)
const NEVER_EVIDENCE: readonly string[] = ["identity", "credit_report", "croa_document", "dispute_letter", "consent_record"] satisfies VaultClass[];

/** An existing vault document as the link rule reads it: its own company, and its contact's and its deal's (null: none, or no company). */
export type LinkCandidate = {
  id: number;
  class: string;
  status: string;
  mime: string;
  company_id: number | null;
  contact_company: number | null;
  deal_company: number | null;
};
export type LinkRefusal = "company" | "disposed" | "class";

/** Why grant_document_link would refuse the document for a workspace of `companyId`, in its order (GR001 first), or null. */
export function linkRefusal(doc: LinkCandidate, companyId: number): LinkRefusal | null {
  const named = [doc.company_id, doc.contact_company, doc.deal_company].filter((c) => c !== null);
  if (named.length === 0 || named.some((c) => c !== companyId)) return "company";
  if (doc.status === "disposed") return "disposed";
  if (NEVER_EVIDENCE.includes(doc.class)) return "class";
  return null;
}

/**
 * Whether the picker offers it: one the database takes (linkRefusal), stored, a PDF or a DOCX (the types facts are read from; the
 * database would link an image, which could never be read), and not linked to this workspace yet.
 */
export const offerable = (doc: LinkCandidate, companyId: number, linked: ReadonlySet<number>) =>
  linkRefusal(doc, companyId) === null && doc.status === "stored" && Object.hasOwn(GRANT_UPLOAD_TYPES, doc.mime) && !linked.has(doc.id);

export type UnscannedPolicy = "ask" | "block" | "allow";
type Tone = "neutral" | "success" | "warning" | "info" | "danger";

// Phase 3 Task 39 (spec §4.8): the kinds used only with the client's signed permission, and the purpose each one's permission names
export const CONSENT_PURPOSE = { reviewer_feedback: "reviewer_feedback_use", past_application: "past_application_reuse" } as const;
export type ConsentKind = keyof typeof CONSENT_PURPOSE;
/** A document's permission that is not revoked (grant_document_consents). */
export type ConsentRecord = {
  id: number;
  scope: "this_application" | "future_applications";
  application_id: number | null;
  signer_name: string;
  signer_role: string;
  signed_on: string;
};

/** A workspace's linked document as the page reads it: the link, its vault row's name and status, and how many facts were read from it. */
export type DocumentRecord = {
  id: number;
  vault_document_id: number;
  kind: string;
  text_status: "pending" | "awaiting_ack" | "blocked" | "read" | "no_text" | "too_large" | "failed";
  scan_status: "unscanned" | "clean" | "infected" | "scan_failed";
  unscanned_ack_at: string | null;
  pages: number | null;
  created_at: string;
  file_name: string;
  vault_status: string;
  facts: number;
  consent: ConsentRecord | null; // its newest permission not revoked
  last_code: string | null; // FR-5 fix round 1 (F-6): its newest reading run's error code (grant_ai_runs), null for none or one that worked
};
export type DocAction = "read_anyway" | "retry" | "review" | "record_consent" | "revoke_consent";
export type DocumentView = {
  id: number;
  vaultDocumentId: number;
  name: string;
  kind: string;
  added: string;
  scan: { words: string; tone: Tone } | null; // the malware check; none once a scanner found it clean (never said)
  status: { words: string; tone: Tone };
  detail: string | null;
  actions: DocAction[];
  canOpen: boolean;
  // reviewer comments and past applications only: the permission recorded, in words, or none yet
  consent: { kind: ConsentKind; recorded: { id: number; words: string } | null } | null;
};

// fix wave B (carry, Task 11; spec §11 "wherever it appears"): the vault's lists, the packs and the contract file views show the same words
export const SCAN: Record<Exclude<DocumentRecord["scan_status"], "clean">, { words: string; tone: Tone }> = {
  unscanned: { words: "Not scanned for malware", tone: "warning" },
  infected: { words: "Did not pass the malware check", tone: "danger" },
  scan_failed: { words: "The malware check could not finish", tone: "danger" },
};
const READING = { words: "Reading", tone: "info" } as const;
// GR010's words (CODE_MESSAGES, which this client-safe file cannot import; documents.test.ts holds them equal)
const NOT_READ_HERE = "Your agency does not read files that have not been scanned for malware.";
const BLOCKED = { words: "Blocked", tone: "danger" } as const;

/** A recorded permission in plain words: what it covers, who signed it and on which day. */
function consentWords(c: ConsentRecord, applications: ReadonlyMap<number, string>) {
  const covers = c.scope === "future_applications" ? "future applications" : `${applications.get(c.application_id ?? 0) ?? "one application"} only`;
  return `Permission recorded for ${covers}. Signed by ${c.signer_name} (${c.signer_role}) on ${dayWords(c.signed_on)}.`;
}

/**
 * One linked document's row: its real state (spec §9.3: reading, N facts found, no readable text, failed), and what may be done. Reviewer
 * comments are kept and never read (spec §4.8), so they show no reading state and no reading control; they and past applications offer to
 * record the client's signed permission, or show the one recorded with Revoke permission. `applications` names the workspace's
 * applications by their grant, for a permission that covers one.
 */
export function documentView(
  doc: DocumentRecord,
  { policy, archived, timeZone, applications = new Map() }: { policy: UnscannedPolicy; archived: boolean; timeZone: string; applications?: ReadonlyMap<number, string> },
): DocumentView {
  const base = {
    id: doc.id,
    vaultDocumentId: doc.vault_document_id,
    name: doc.file_name,
    kind: Object.hasOwn(DOC_KIND_LABELS, doc.kind) ? DOC_KIND_LABELS[doc.kind as GrantDocKind] : "Other",
    added: `Added ${dayIn(doc.created_at, timeZone)}`,
    scan: doc.scan_status === "clean" ? null : SCAN[doc.scan_status],
  };
  const ended = (status: DocumentView["status"], detail: string | null) => ({ ...base, status, detail, actions: [] as DocAction[], canOpen: false, consent: null });
  // disposed: by an approved disposal, or an upload whose finish never ran, a day on (T11-e)
  if (doc.vault_status === "disposed") return ended({ words: "Disposed of", tone: "neutral" }, null);
  if (doc.vault_status !== "stored") return ended({ words: "Upload not finished", tone: "neutral" }, "The file has not arrived. If the upload stopped, upload it again.");
  if (doc.scan_status === "infected" || doc.scan_status === "scan_failed") return ended(BLOCKED, "It is never read or opened.");
  // Phase 4 (grant writer Task 24, ruling T22-b): the client package a release stored is our own file, never evidence, so it is never read:
  // no Try again, no Read it anyway. Phase 4 fix wave FW-e M7: a release whose move then failed stores one too, so the tab never says
  // released (this row does not tell); the Release page does
  if (doc.kind === PLATFORM_EXPORT_KIND) {
    return { ...base, status: { words: "Package made here", tone: "neutral" },
      detail: "Made on the Release page, which says whether it was released to the client. It is never read for facts.", actions: [], canOpen: true,
      consent: null }; // sync S2: not a kind that takes the client's permission (Phase 3 Task 39's CONSENT_PURPOSE)
  }

  const consentKind = Object.hasOwn(CONSENT_PURPOSE, doc.kind) ? (doc.kind as ConsentKind) : null;
  const shown = (status: DocumentView["status"], detail: string | null, actions: DocAction[]): DocumentView => {
    const all: DocAction[] = consentKind ? [...actions, doc.consent ? "revoke_consent" : "record_consent"] : actions;
    const consent = consentKind && { kind: consentKind, recorded: doc.consent && { id: doc.consent.id, words: consentWords(doc.consent, applications) } };
    return { ...base, status, detail, actions: archived ? all.filter((a) => a === "review") : all, canOpen: true, consent };
  };
  if (doc.kind === "reviewer_feedback") return shown({ words: "Kept, not read", tone: "neutral" }, "Reviewer comments are stored here. Nothing is read from them.", []);

  const unscanned = doc.scan_status === "unscanned";
  const askFirst = unscanned && policy === "ask" && doc.unscanned_ack_at === null; // Read it anyway is offered, once, under ask only
  const blockedNow = unscanned && policy === "block";
  let status: DocumentView["status"];
  let detail: string | null = null;
  let actions: DocAction[] = [];
  switch (doc.text_status) {
    case "read":
      status = doc.facts > 0 ? { words: `${plural(doc.facts, "fact")} found`, tone: "success" } : { words: "No facts found", tone: "neutral" };
      detail = doc.facts > 0 ? null : "Enter its facts by hand in Onboarding.";
      actions = doc.facts > 0 ? ["review"] : [];
      break;
    case "too_large":
      status = { words: "Too long to read", tone: "neutral" };
      detail = "Enter its facts by hand in Onboarding.";
      break;
    case "no_text":
      status = { words: "No readable text", tone: "warning" };
      detail = "It may be a scan with no text in it. Try again, or enter its facts by hand.";
      actions = ["retry"];
      break;
    case "failed": {
      // FR-5 fix round 1 (F-6): stopped because AI, or its Grants job, is off: who can turn it back on. Fix round 2 (N-1, ruling FR-bb): Try
      // again stays, since this row cannot tell that the switch is back on; a retry while it is off fails with the same words
      const off = doc.last_code === "AI_OFF" ? AI_OFF_WORDS : doc.last_code !== null && Object.hasOwn(JOB_OFF_WORDS, doc.last_code) ? JOB_OFF_WORDS[doc.last_code as keyof typeof JOB_OFF_WORDS] : null;
      status = { words: "Could not read", tone: "danger" };
      detail = off ?? "Try again, or enter its facts by hand.";
      actions = ["retry"];
      break;
    }
    case "blocked":
      status = BLOCKED;
      detail = blockedNow ? NOT_READ_HERE : "It was not read under your agency's earlier rule for files not scanned for malware.";
      actions = blockedNow ? [] : ["retry"];
      break;
    default: // pending, awaiting_ack
      if (blockedNow) {
        status = BLOCKED;
        detail = NOT_READ_HERE;
      } else if (askFirst) {
        status = { words: "Not read yet", tone: "warning" };
        detail = "Its facts are read only after someone chooses Read it anyway.";
      } else {
        status = READING;
        // the choice was made (or is not needed) but the job that saw it waiting has finished: Try again queues it (T11-f)
        if (doc.text_status === "awaiting_ack") {
          detail = "If this does not change in a few minutes, choose Try again.";
          actions = ["retry"];
        }
      }
  }
  // a read that needs Read it anyway first (Try again answers GR009 until someone chooses it)
  if (askFirst && !blockedNow && doc.text_status !== "read" && doc.text_status !== "too_large") actions = ["read_anyway", ...actions];
  return shown(status, detail, actions);
}
