// Phase 3 Task 37 fix round 1 (task-37-review.md I-2, I-3, M-6, M-7; rulings T37-b, T37-c): the Strategy page's state, pure, and the one
// definition of an open missing item, which the guide's count, the "Missing items" list and the "Still open" list all read.
import { STAFF_LOOKED_UP } from "./facts";
import { beingWritten } from "./guide/steps";
import { RECOMMENDATION_WORDS } from "./guide/words";

export type Recommendation = keyof typeof RECOMMENDATION_WORDS;
const RANK: readonly Recommendation[] = ["decline", "investigate", "proceed"];

export const BUILT = new Set(["ready", "approved", "stale"]);
/** The brief a page reads: the newest built one (ready, approved or stale), and a newer one still building or that failed. Gate 3C I-2:
 *  Readiness reads the same one (assess/run.ts). */
export function currentBriefs<T extends { version: number; status: string }>(briefs: readonly T[]) {
  const sorted = [...briefs].sort((a, b) => b.version - a.version);
  const built = sorted.find((b) => BUILT.has(b.status)) ?? null;
  const pending = sorted[0] && (sorted[0].status === "building" || sorted[0].status === "failed") ? sorted[0] : null;
  return { built, pending };
}

/** Gate 3C I-1: a missing-evidence claim code marks `agency` (a stale source, the AI rule not recorded, low Research Confidence, a person's
 *  check of a rule) is the agency's own work, never a missing item the client is asked for. */
export const forClient = (c: { needs: string }) => c.needs !== "agency";

/** Gate 3C I-1 and ruling G3C-g: where the agency does its own work (needs agency): a fact staff look up and confirm (STAFF_LOOKED_UP) on the
 *  customer's Evidence page; a risk resting on the program's details (funds limited, Task 43a) on the program's page, where it is checked
 *  again; a rule's check (the missing-evidence section) on the application; any other risk of the research on Funder research. */
export function agencyFixOf(claim: { needs: string; section: string; neededFactKey: string | null; sources: readonly { kind: string }[] },
  hrefs: { applicationHref: string; researchHref: string; evidenceHref: string; programHref: string }): { href: string; label: string } | null {
  if (claim.needs !== "agency") return null;
  if (claim.neededFactKey !== null && (STAFF_LOOKED_UP as readonly string[]).includes(claim.neededFactKey)) return { href: hrefs.evidenceHref, label: "Open Evidence" };
  if (claim.sources.some((s) => s.kind === "program")) return { href: hrefs.programHref, label: "Open the program's page" };
  return claim.section === "missing_evidence" ? { href: hrefs.applicationHref, label: "Open the application" } : { href: hrefs.researchHref, label: "Open Funder research" };
}

type HeldDocument = { kind: string; text_status: string; valid_until: string | null; stored: boolean };
/** A workspace document of `kind` in hand on `today` ("YYYY-MM-DD"): stored (never one disposed of, spec §18.3), read, and on or before its last
 *  day. Task 39 fix round 1 (ruling T39-i): reviewer comments are never read in Phase 3, so a stored one is enough. The gaps (openGapIds) and
 *  Readiness's attachments row (assess/run.ts) both read it (Task 42b fix round 1, M-1). */
export const documentInHand = (documents: readonly HeldDocument[], kind: string, today: string) =>
  documents.some((d) => d.kind === kind && d.stored && (d.kind === "reviewer_feedback" || d.text_status === "read") && (d.valid_until === null || d.valid_until >= today));

/** Task 42c (eval gap 7; E9's need rule, "a registration or a document"): a document kind a confirmed fact also shows. The one table: checkBrief,
 *  openGapIds (Task 42d, ruling T42c-b) and, in SQL, private.grant_evidence_held and private.grant_need_differs read it (twin-cases.json
 *  `shown_by_fact` pins the copy). Any other kind is in hand only as the document itself. */
export const SHOWN_BY_FACT: Readonly<Record<string, string>> = { registration: "registrations" };

/**
 * The brief's missing items still open, by claim id: the client's items only (forClient), neither accepted by the client with a note
 * (`accepted` holds the step keys of this build's client confirmations, evidence:<claim id>) nor fixed: its key known (`knownKeys`, the keys of
 * knownFacts: ruling T42b-b, T31-a), or a document of its kind in hand (documentInHand; `stored` is its vault row's status) or, for a kind a fact
 * shows (SHOWN_BY_FACT, Task 42d), that fact's key known. A missing item named in words only is fixed by its acceptance alone.
 */
export function openGapIds(
  gaps: readonly { id: number; neededFactKey: string | null; neededDocKind: string | null; needs: string }[],
  o: { knownKeys: ReadonlySet<string>; documents: readonly HeldDocument[]; accepted: ReadonlySet<string>; today: string },
): number[] {
  const shownBy = (kind: string) => Object.hasOwn(SHOWN_BY_FACT, kind) && o.knownKeys.has(SHOWN_BY_FACT[kind]!);
  const fixed = (g: (typeof gaps)[number]) => g.neededFactKey !== null ? o.knownKeys.has(g.neededFactKey)
    : g.neededDocKind !== null && (documentInHand(o.documents, g.neededDocKind, o.today) || shownBy(g.neededDocKind));
  return gaps.filter((g) => forClient(g) && !o.accepted.has(`evidence:${g.id}`) && !fixed(g)).map((g) => g.id);
}

/**
 * FR-3 (L48): accepting a missing item is a sign-off, which spec §4.7 leaves out of the changes that stale a brief, so the brief keeps the
 * words it was built with. One line under it names what the client accepted since (`confirmed`: this build's sign-offs, evidence:<claim id>).
 */
export function acceptedSinceBuilt(gaps: readonly { id: number; text: string }[], confirmed: ReadonlySet<string>): string | null {
  const accepted = gaps.filter((g) => confirmed.has(`evidence:${g.id}`));
  if (accepted.length === 0) return null;
  if (accepted.length > 1) return `Built before the client accepted going without ${accepted.length} missing items. The brief's words may still ask for them.`;
  const text = accepted[0]!.text.trim();
  return `Built before the client accepted going without this: ${text}${/[.!?]$/.test(text) ? "" : "."} The brief's words may still ask for it.`;
}

export type StrategyInput = {
  stage: string;
  decision: "eligible" | "ineligible" | "needs_verification" | null;
  /** prepared outside the platform: the strategy steps do not apply there */
  outside: boolean;
  ended: boolean;
  archived: boolean;
  /** the grant is certainly closed now */
  closed: boolean;
  profileState: "none" | "building" | "ready" | "approved";
  /** an owner or admin of the client's agency */
  admin: boolean;
  /** the newest built brief (ready, approved or stale) */
  brief: { status: string; recommendation: Recommendation | null; cap: Recommendation | null; testData: boolean; professionalReview: string | null; submitted: boolean } | null;
  /** Phase 5 bridge B6 (fix round 1, I2): while it is written, the guide's step comes before the brief (eligibility, a check that runs, a closed grant) */
  held?: boolean;
  /** a newer brief still building, or one that failed */
  pending: "building" | "failed" | null;
  /** the brief's live missing items, and those still open (openGapIds) */
  gaps: readonly { id: number; text: string }[];
  openGapIds: readonly number[];
  /** the client's confirmations recorded for this build of the brief, by step key */
  confirmed: ReadonlySet<string>;
  /** the points the brief lists for a grant professional, and the review or waiver recorded for every one */
  points: readonly string[];
  professional: "reviewed" | "waived" | "none";
};
export type StrategyState = {
  /** strategy work can change: not ended, not archived, not INELIGIBLE */
  open: boolean;
  /** the grant has research, ready or still building, so Start strategy research reads nothing (M-6) */
  researched: boolean;
  /** the page's one primary action */
  primary: "start" | "build" | "rebuild" | "submit" | "approve" | null;
  /** the recommendations the approval form offers (carry 7), and why each other one is not offered */
  allowed: Recommendation[];
  notOffered: { recommendation: Recommendation; why: string }[];
  /** what is still open, listed under Investigate further */
  openItems: string[];
  /** Not reviewed by a grant professional */
  waived: boolean;
};

/** The Strategy page's state (spec §10.3, §10.4, §13.2, §15.3): one primary action per state, the approval choices, what is still open. */
export function strategyState(i: StrategyInput): StrategyState {
  const open = !i.ended && !i.archived && i.decision !== "ineligible";
  const status = i.brief?.status ?? null;
  const buildable = i.profileState === "approved" && !i.closed;
  const before = i.stage === "eligibility_review" || i.stage === "client_information_needed";
  // Phase 5 bridge B6: at drafting and internal review a brief that went stale (or was approved to investigate) is built, submitted and approved
  // again where the application stands, after what the guide puts first (`held`, B6-c); from client review on nothing is reopened here (B6-d)
  const writing = beingWritten(i);
  const past = !writing && !before && i.stage !== "strategy_in_progress" && i.stage !== "strategy_approval";
  const primary: StrategyState["primary"] =
    !open || past || (writing && i.held) ? null
      : before ? (i.decision !== null && !i.closed ? "start" : null)
      : i.pending === "building" ? null
      : status === "ready" ? (i.stage === "strategy_in_progress" || (writing && !i.brief!.submitted) ? "submit" : i.admin ? "approve" : null)
      : status === "stale" ? (buildable ? "build" : null)
      // T37-c: an approved brief to investigate further is built again from here, once the open items are settled
      : status === "approved" ? (i.brief!.recommendation === "investigate" && buildable ? "rebuild" : null)
      : i.stage === "strategy_in_progress" && buildable ? "build"
      : null;

  const cap = i.brief?.cap ?? "decline";
  const why = (rec: Recommendation) => i.closed && rec !== "decline" ? "the grant is closed."
    : rec === "proceed" && i.brief?.testData ? "this brief is built from test data."
    : RANK.indexOf(rec) > RANK.indexOf(cap) ? `the most this brief allows is ${RECOMMENDATION_WORDS[cap].label}.` : null;
  const choices = [...RANK].reverse();
  const stillOpen = new Set(i.openGapIds);
  return {
    open,
    researched: i.profileState !== "none",
    primary,
    allowed: choices.filter((rec) => why(rec) === null),
    notOffered: choices.flatMap((rec) => {
      const w = why(rec);
      return w ? [{ recommendation: rec, why: w }] : [];
    }),
    openItems: [
      ...i.gaps.filter((g) => stillOpen.has(g.id)).map((g) => g.text),
      ...(!i.confirmed.has("objectives") ? ["The client's confirmation of the objectives"] : []),
      ...(!i.confirmed.has("budget") ? ["The client's confirmation of the budget"] : []),
      ...(i.points.length > 0 && i.professional === "none" ? ["A grant professional's review of the points listed"] : []),
    ],
    waived: i.brief?.professionalReview === "waived" || (i.brief?.professionalReview == null && i.professional === "waived"),
  };
}
