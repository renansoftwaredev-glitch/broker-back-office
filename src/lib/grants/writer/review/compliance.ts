// Grant writer Phase 4 Task 16 (spec §13.4): the compliance pass, code only, run with every review. Every required section has text on the
// proposal's research; every instruction is held by a section; counts within limits; every word or page limit applied to a section or held as
// a hand check (Task 26a, I3, T26a-b); every gap listed; every attachment against the
// workspace's documents of its kind (read, not expired); registrations against the eligibility findings; a grant that is closed (fix wave
// FW-e M5); the deadline with its time and zone (F2); the AI-use disclosure where the rule requires one. Each failure is a critical or major finding with origin "code"; what code cannot
// decide is major, a check by hand. The texts quote the funder, the grant record and the current text only, never the brief: a finding's
// text goes back to the reviewer with the next round (§13.1). Pure.
import { DOC_KIND_LABELS } from "@/lib/grants/documents";
import { fold } from "@/lib/grants/research/split";
import { zonedWords } from "@/lib/grants/time";
import type { WriterInputV1 } from "../contract/packet-v1";
import type { SectionBody } from "../draft/body";
import { counts } from "../draft/counts";
import { limitOf, type SkeletonSection, wordIn } from "../plan/skeleton";

export const FINDING_TEXT_MAX = 600; // characters of a finding's text and of its advice (spec §5.4)
const QUOTE_MAX = 300;

export type Finding = {
  origin: "code";
  rule: string; // Task 17 (ruling T16-d): the check it comes from; a person's decision carries into the next round for the same rule and subject
  severity: "critical" | "major";
  kind: "compliance" | "limit" | "missing_evidence";
  sectionId: number | null;
  sentenceIds: number[];
  evidenceRefKeys: string[];
  text: string; // the problem
  advice: string; // what to change
};

export type ComplianceState = {
  today: string; // "YYYY-MM-DD" in the client's time zone: a document holds through its validUntil day
  inputId: number; // the proposal's research
  // the proposal's sections, each with its current version (null: none yet)
  sections: (Pick<SkeletonSection, "title" | "required" | "sourceRefKeys" | "limit"> & { id: number; current: { body: SectionBody; inputId: number } | null })[];
  handChecks: string[]; // the ref keys of the plan's "Check by hand" limits (grant_proposals.plan_hand_checks)
  documents: { kind: string; textStatus: string; validUntil: string | null }[]; // the workspace's grant_documents, none disposed (documentsOf)
  closed: boolean; // fix wave FW-e M5: the grant is certainly closed now (private.grant_application_closed, through grant_writer_grant_closed)
};

/** The workspace's grant_documents rows as the compliance state takes them, with their vault document's status: a disposed document (or one
 *  whose vault row is gone or out of reach) is left out, so it never counts as the attachment the funder asks for (Task 17). */
export function documentsOf(rows: { kind: string; text_status: string; valid_until: string | null; vault_documents: { status: string } | null }[]): ComplianceState["documents"] {
  return rows.filter((d) => d.vault_documents !== null && d.vault_documents.status !== "disposed")
    .map((d) => ({ kind: d.kind, textStatus: d.text_status, validUntil: d.valid_until }));
}

const clip = (s: string, max: number) => {
  const cp = Array.from(s);
  return cp.length <= max ? s : `${cp.slice(0, max - 1).join("")}…`;
};
const q = (s: string) => `"${clip(s, QUOTE_MAX)}"`;
const textOf = (b: SectionBody) => b.paragraphs.map((p) => p.sentences.map((x) => x.text).join(" ")).join(" ");
const CONFIRM = "Confirm it with the funder before the client submits.";
const LIMIT_APPLY = "Apply it to a section on the Plan page. If it was checked another way, an owner or admin can reject this finding with a note saying how.";
const LIMIT_BY_HAND = "The Plan page cannot apply a limit in this unit, so check it by hand. Then an owner or admin can reject this finding with a note saying how it was checked.";

export function compliance(input: WriterInputV1, state: ComplianceState): Finding[] {
  const p = input.packet;
  const out: Finding[] = [];
  const add = (rule: string, severity: Finding["severity"], kind: Finding["kind"], text: string, advice: string,
               at: { sectionId?: number; sentenceIds?: number[]; refs?: string[] } = {}) =>
    out.push({
      origin: "code", rule, severity, kind, sectionId: at.sectionId ?? null, sentenceIds: at.sentenceIds ?? [], evidenceRefKeys: at.refs ?? [],
      text: clip(text, FINDING_TEXT_MAX), advice: clip(advice, FINDING_TEXT_MAX),
    });

  for (const s of state.sections) {
    const v = s.current;
    const title = q(s.title);
    if (v === null || v.body.paragraphs.length === 0) {
      if (s.required) add("section_missing", "critical", "compliance", `${title} is required and has no text.`, "Write it before going on.", { sectionId: s.id });
      continue;
    }
    if (v.inputId !== state.inputId)
      add("section_stale", "critical", "compliance", `${title} is written on earlier research.`, "Take the new research into it before going on.", { sectionId: s.id });
    // a page limit is measured at export (Task 9)
    if (s.limit !== null && s.limit.kind !== "pages") {
      const n = counts(v.body)[s.limit.kind];
      if (n > s.limit.value)
        add("limit", "critical", "limit", `${title} has ${n.toLocaleString("en-US")} ${s.limit.kind}; the funder's limit is ${s.limit.value.toLocaleString("en-US")}.`,
          "Shorten it before going on.", { sectionId: s.id, refs: [s.limit.refKey] });
    }
    for (const para of v.body.paragraphs)
      for (const x of para.sentences)
        if (x.kind === "gap") add("gap", "critical", "missing_evidence", `In ${title}: ${x.text}`, "Fill it in from a confirmed source, or remove the sentence, before going on.", { sectionId: s.id, sentenceIds: [x.id] });
  }

  // ruling T16-a: an instruction that names a part is a section's source (spec §9.1); one that names no part is a rule for the whole
  // application (a form, a language), which a person checks
  const held = new Set(state.sections.flatMap((s) => s.sourceRefKeys));
  for (const i of p.requirements.instructions) {
    const key = `item:${i.id}`;
    if (!i.value?.name)
      add("instruction_check", "major", "compliance", `Check by hand that the application meets this instruction of the funder: ${q(i.text)}`,
        "If it does not, change the text or the form before the client submits.", { refs: [key] });
    else if (!held.has(key))
      add("instruction_unheld", "major", "compliance", `No section holds this instruction of the funder: ${q(i.text)}`,
        "Add it to a section's sources on the Plan page, or check by hand that the application meets it.", { refs: [key] });
  }

  // Task 26a (whole-branch review I3; ruling T26a-b): the plan takes the funder's limits once, when it is built, so a limit that newer research
  // brought reaches no section and no hand check. Every word or page limit that no section applies and the plan's hand checks do not hold is
  // critical. The Plan page applies a limit in pages, words or characters (limitOf); it adds no hand check of its own, so a limit checked
  // another way clears by an owner's or admin's rejection with a note, which the release honours (T17-a)
  const placed = new Set([...state.sections.flatMap((s) => (s.limit === null ? [] : [s.limit.refKey])), ...state.handChecks]);
  for (const r of p.requirements.submission)
    if ((r.value?.kind === "word_limit" || r.value?.kind === "page_limit") && !placed.has(`item:${r.id}`))
      add("limit_unapplied", "critical", "limit", `This limit of the funder is not applied to any section: ${q(r.text)}`,
        limitOf(r) === null ? LIMIT_BY_HAND : LIMIT_APPLY, { refs: [`item:${r.id}`] });

  for (const r of p.requirements.submission) {
    const v = r.value;
    if (v?.kind !== "attachment") continue;
    const name = q(v.name ?? r.text);
    if (v.doc_kind === null) {
      add("attachment_kind_unknown", "major", "compliance", `The funder asks for ${name}, and does not say what kind of document it is.`, "Check by hand that the client has it.", { refs: [`item:${r.id}`] });
      continue;
    }
    const label = DOC_KIND_LABELS[v.doc_kind].toLowerCase();
    const ofKind = state.documents.filter((d) => d.kind === v.doc_kind);
    const read = ofKind.filter((d) => d.textStatus === "read");
    if (read.some((d) => d.validUntil === null || d.validUntil >= state.today)) continue;
    const why = ofKind.length === 0 ? `There is no ${label} document in the workspace.`
      : read.length === 0 ? `No ${label} document in the workspace has been read yet.`
      : `Every ${label} document in the workspace has expired.`;
    add("attachment_missing", "critical", "compliance", `The funder asks for ${name}. ${why}`, "Add a current document of that kind on the Documents page.", { refs: [`item:${r.id}`] });
  }

  const findings = p.eligibility.findings;
  for (const r of p.requirements.rules) {
    if (r.kind !== "registration") continue;
    const mine = findings.filter((f) => f.requirementId === r.id);
    if (mine.length === 0 || mine.some((f) => f.outcome !== "met"))
      add("registration_unmet", "critical", "compliance", `The eligibility check does not show this registration as met: ${q(r.text)}`,
        "Record the registration on the client's profile, then run the eligibility check again.", { refs: [`requirement:${r.id}`, ...mine.map((f) => `finding:${f.id}`)] });
  }
  // ruling T16-b: writer-packet/1 does not link a submission rule to the registration requirement it restates (contract request A7 asks
  // Phase 3 for the link), so a listed registration passes only when a met registration finding, or its requirement, names it in whole
  // words; otherwise a person checks it (fail closed)
  const rules = new Map(p.requirements.rules.map((r) => [r.id, r]));
  const metTexts = findings
    .filter((f) => f.kind === "registration" && f.outcome === "met")
    .flatMap((f) => [f.text, f.requirementId === null ? "" : (rules.get(f.requirementId)?.text ?? "")].map(fold));
  for (const r of p.requirements.submission) {
    if (r.value?.kind !== "registration") continue;
    const name = r.value.name || r.text; // Task 17: a blank name is no name (wordIn("") would pass)
    if (!metTexts.some((t) => wordIn(fold(name), t)))
      add("registration_unlisted", "major", "compliance", `The funder asks for ${q(name)}, and the eligibility check shows no met registration that names it.`,
        "Check by hand that the client holds it.", { refs: [`item:${r.id}`] });
  }

  // fix wave FW-e M5: past its deadline (or closed by the funder or archived) the grant takes no application; an owner or admin may
  // reject the finding with a note when the funder says otherwise
  if (state.closed)
    add("deadline_passed", "critical", "compliance", "The grant is closed: its deadline has passed, or the funder closed it or archived it.",
      "Check with the funder whether it still takes this application before going on.");

  // F2 (contract §3): the grant record gives the deadline line, as the checklist shows it, and is checked against the research
  const o = input.opportunity;
  const d = p.requirements.deadline;
  const recordAt = o.closeTimeBasis === "unknown" ? null : o.closeAt;
  const researchAt = d.basis === "unknown" ? null : d.closeAt;
  const tz = o.closeTz ?? "UTC";
  if (recordAt === null) {
    const said = o.closeDateText ?? d.text;
    const source = said === null ? "The source gives no closing date or time." : `The source says: ${q(said)}`;
    add("deadline_unknown", "major", "compliance", `Deadline: time unknown. ${source}${researchAt === null ? "" : ` The research reads ${zonedWords(new Date(researchAt), tz)}.`}`,
      "Confirm the closing date, time and time zone with the funder before the client submits.");
  } else {
    if (o.closeTz === null) add("deadline_zone", "major", "compliance", `Deadline: ${zonedWords(new Date(recordAt), tz)}, time zone unknown.`, CONFIRM);
    if (researchAt !== null && new Date(recordAt).getTime() !== new Date(researchAt).getTime())
      add("deadline_mismatch", "major", "compliance", `The grant record's deadline, ${zonedWords(new Date(recordAt), tz)}, is not the research's, ${zonedWords(new Date(researchAt), tz)}.`, CONFIRM);
  }

  if (p.aiUse.rule === "disclosure_required") {
    const words = p.aiUse.disclosureText;
    const refs = p.aiUse.citation === null ? [] : [`section:${p.aiUse.citation.sectionId}`];
    const all = state.sections.map((s) => (s.current === null ? "" : textOf(s.current.body))).join(" ");
    // ruling T16-c: a funder may require a disclosure and prescribe no wording (P3 §4.4), so null is a hand check, never critical
    if (words === null)
      add("disclosure_no_wording", "major", "compliance", "The funder requires a disclosure of AI use and gives no wording for it.",
        "Check by hand how and where the client must make it.", { refs });
    else if (!fold(all.normalize("NFC")).includes(fold(words.normalize("NFC"))))
      add("disclosure_missing", "major", "compliance", `The funder requires a disclosure of AI use, and no section holds it yet: ${q(words)}`,
        "Add it where the funder asks, or check by hand that the client makes it in the application form.", { refs });
  }
  return out;
}

/** A critical finding of the compliance pass an owner or admin rejected in a round, as grant_review_findings holds it. */
export type RejectedFinding = { code_rule: string | null; kind: string; section_id: number | null; sentence_ids: number[]; evidence_ref_keys: string[]; text: string };
const sameList = <T>(a: T[], b: T[]) => a.length === b.length && a.every((x, i) => x === b[i]);
/** Ruling T17-a: the pass's critical findings that no rejected one holds (the same rule and subject, as grant_review_request matches a
 *  subject: a gap, or a finding on no section and no source, by its words too). The release refuses them (GR110); the writing guide's step
 *  16 waits on them (fix wave round 1, I1). */
export const unrejectedCritical = (findings: Finding[], rejected: RejectedFinding[]) => findings.filter((f) => f.severity === "critical"
  && !rejected.some((o) => o.code_rule === f.rule && o.section_id === f.sectionId && sameList(o.sentence_ids, f.sentenceIds)
    && sameList(o.evidence_ref_keys, f.evidenceRefKeys)
    && (o.text === f.text.trim() || (o.kind !== "missing_evidence" && (o.section_id !== null || o.evidence_ref_keys.length > 0)))));
