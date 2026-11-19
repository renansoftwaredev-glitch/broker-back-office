// Grant writer Phase 4 Task 16 (spec §13.4): the compliance pass, code only, run with every review. Every required section has text on the
// proposal's research; every instruction is held by a section; counts within limits; every gap listed; every attachment against the
// workspace's documents of its kind (read, not expired); registrations against the eligibility findings; the deadline with its time and zone
// (F2); the AI-use disclosure where the rule requires one. Each failure is a critical or major finding with origin "code"; what code cannot
// decide is major, a check by hand. The texts quote the funder, the grant record and the current text only, never the brief: a finding's
// text goes back to the reviewer with the next round (§13.1). Pure.
import { DOC_KIND_LABELS } from "@/lib/grants/documents";
import { fold } from "@/lib/grants/research/split";
import { zonedWords } from "@/lib/grants/time";
import type { WriterInputV1 } from "../contract/packet-v1";
import type { SectionBody } from "../draft/body";
import { counts } from "../draft/counts";
import type { SkeletonSection } from "../plan/skeleton";

export const FINDING_TEXT_MAX = 600; // characters of a finding's text and of its advice (spec §5.4)
const QUOTE_MAX = 300;

export type Finding = {
  origin: "code";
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
  documents: { kind: string; textStatus: string; validUntil: string | null }[]; // the workspace's grant_documents
};

const clip = (s: string, max: number) => {
  const cp = Array.from(s);
  return cp.length <= max ? s : `${cp.slice(0, max - 1).join("")}…`;
};
const q = (s: string) => `"${clip(s, QUOTE_MAX)}"`;
const textOf = (b: SectionBody) => b.paragraphs.map((p) => p.sentences.map((x) => x.text).join(" ")).join(" ");
const CONFIRM = "Confirm it with the funder before the client submits.";

export function compliance(input: WriterInputV1, state: ComplianceState): Finding[] {
  const p = input.packet;
  const out: Finding[] = [];
  const add = (severity: Finding["severity"], kind: Finding["kind"], text: string, advice: string, at: { sectionId?: number; sentenceIds?: number[]; refs?: string[] } = {}) =>
    out.push({
      origin: "code", severity, kind, sectionId: at.sectionId ?? null, sentenceIds: at.sentenceIds ?? [], evidenceRefKeys: at.refs ?? [],
      text: clip(text, FINDING_TEXT_MAX), advice: clip(advice, FINDING_TEXT_MAX),
    });

  for (const s of state.sections) {
    const v = s.current;
    const title = q(s.title);
    if (v === null || v.body.paragraphs.length === 0) {
      if (s.required) add("critical", "compliance", `${title} is required and has no text.`, "Write it before going on.", { sectionId: s.id });
      continue;
    }
    if (v.inputId !== state.inputId)
      add("critical", "compliance", `${title} is written on earlier research.`, "Take the new research into it before going on.", { sectionId: s.id });
    // a page limit is measured at export (Task 9)
    if (s.limit !== null && s.limit.kind !== "pages") {
      const n = counts(v.body)[s.limit.kind];
      if (n > s.limit.value)
        add("critical", "limit", `${title} has ${n.toLocaleString("en-US")} ${s.limit.kind}; the funder's limit is ${s.limit.value.toLocaleString("en-US")}.`,
          "Shorten it before going on.", { sectionId: s.id, refs: [s.limit.refKey] });
    }
    for (const para of v.body.paragraphs)
      for (const x of para.sentences)
        if (x.kind === "gap") add("critical", "missing_evidence", `In ${title}: ${x.text}`, "Fill it in from a confirmed source, or remove the sentence, before going on.", { sectionId: s.id, sentenceIds: [x.id] });
  }

  const held = new Set(state.sections.flatMap((s) => s.sourceRefKeys));
  for (const i of p.requirements.instructions)
    if (!held.has(`item:${i.id}`))
      add("major", "compliance", `No section holds this instruction of the funder: ${q(i.text)}`,
        "Add it to a section's sources on the Plan page, or check by hand that the application meets it.", { refs: [`item:${i.id}`] });

  for (const r of p.requirements.submission) {
    const v = r.value;
    if (v.kind !== "attachment") continue;
    const name = q(v.name ?? r.text);
    if (v.doc_kind === null) {
      add("major", "compliance", `The funder asks for ${name}, and does not say what kind of document it is.`, "Check by hand that the client has it.", { refs: [`item:${r.id}`] });
      continue;
    }
    const label = DOC_KIND_LABELS[v.doc_kind].toLowerCase();
    const ofKind = state.documents.filter((d) => d.kind === v.doc_kind);
    const read = ofKind.filter((d) => d.textStatus === "read");
    if (read.some((d) => d.validUntil === null || d.validUntil >= state.today)) continue;
    const why = ofKind.length === 0 ? `There is no ${label} document in the workspace.`
      : read.length === 0 ? `No ${label} document in the workspace has been read yet.`
      : `Every ${label} document in the workspace has expired.`;
    add("critical", "compliance", `The funder asks for ${name}. ${why}`, "Add a current document of that kind on the Documents page.", { refs: [`item:${r.id}`] });
  }

  const findings = p.eligibility.findings;
  for (const r of p.requirements.rules) {
    if (r.kind !== "registration") continue;
    const mine = findings.filter((f) => f.requirementId === r.id);
    if (mine.length === 0 || mine.some((f) => f.outcome !== "met"))
      add("critical", "compliance", `The eligibility check does not show this registration as met: ${q(r.text)}`,
        "Record the registration on the client's profile, then run the eligibility check again.", { refs: [`requirement:${r.id}`, ...mine.map((f) => `finding:${f.id}`)] });
  }
  // shortcut: a submission rule names a registration in the funder's words and links to no finding, so it counts as shown once any
  // registration finding is met; upgrade when the packet links a submission rule to the requirement it restates
  const registered = findings.some((f) => f.kind === "registration" && f.outcome === "met");
  for (const r of p.requirements.submission)
    if (r.value.kind === "registration" && !registered)
      add("major", "compliance", `The funder asks for ${q(r.value.name ?? r.text)}, and the eligibility check shows no registration as met.`,
        "Check by hand that the client holds it.", { refs: [`item:${r.id}`] });

  // F2: the grant record's deadline line, else the research's; the two must agree when both give a time
  const o = input.opportunity;
  const d = p.requirements.deadline;
  const recordAt = o.closeTimeBasis === "unknown" ? null : o.closeAt;
  const researchAt = d.basis === "unknown" ? null : d.closeAt;
  const at = recordAt ?? researchAt;
  const said = o.closeDateText ?? d.text;
  if (at === null)
    add("major", "compliance", `Deadline: time unknown. ${said === null ? "The source gives no closing date or time." : `The source says: ${q(said)}`}`,
      "Confirm the closing date, time and time zone with the funder before the client submits.");
  else if (o.closeTz === null) add("major", "compliance", `Deadline: ${zonedWords(new Date(at), "UTC")}, time zone unknown.`, CONFIRM);
  if (recordAt !== null && researchAt !== null && new Date(recordAt).getTime() !== new Date(researchAt).getTime()) {
    const tz = o.closeTz ?? "UTC";
    add("major", "compliance", `The grant record's deadline, ${zonedWords(new Date(recordAt), tz)}, is not the research's, ${zonedWords(new Date(researchAt), tz)}.`, CONFIRM);
  }

  if (p.aiUse.rule === "disclosure_required") {
    const words = p.aiUse.disclosureText;
    const refs = p.aiUse.citation === null ? [] : [`section:${p.aiUse.citation.sectionId}`];
    const all = state.sections.map((s) => (s.current === null ? "" : textOf(s.current.body))).join(" ");
    if (words === null)
      add("critical", "compliance", "The funder requires a disclosure of AI use, and the research holds no wording for it.",
        "Add the funder's wording on the Funder research page, then take the new research.", { refs });
    else if (!fold(all.normalize("NFC")).includes(fold(words.normalize("NFC"))))
      add("major", "compliance", `The funder requires a disclosure of AI use, and no section holds it yet: ${q(words)}`,
        "Add it where the funder asks, or check by hand that the client makes it in the application form.", { refs });
  }
  return out;
}
