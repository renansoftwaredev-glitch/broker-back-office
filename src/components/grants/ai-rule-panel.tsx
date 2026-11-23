import { Collapsible } from "@/components/collapsible";
import { dayIn } from "@/lib/format";
import type { AiRuleView } from "@/lib/grants/data";
import { type AiUseRule, CHECKING_WORDS, RULE_WORDS, SCOPE_WORDS, scopeOf } from "@/lib/grants/research/ai-rule";
import { AiRuleForm, ApproveRule, type RuleDocument, type RuleTarget } from "./ai-rule-form";
import { SourceLink } from "./source-line";
import { TermTip } from "./term-tip";

export const NOT_RECORDED = "We have not recorded this funder's rule on AI-written text. Find it in the funder's documents and record it.";
const host = (url: string) => (URL.canParse(url) ? new URL(url).hostname : url);
const tone = (rule: AiUseRule | "not_stated") => (rule === "not_stated" ? "warning" : scopeOf(rule) === "full_drafting" ? "success" : "neutral");

export function RuleChip({ rule }: { rule: AiUseRule | "not_stated" }) {
  return <TermTip term={RULE_WORDS[rule].label} tip={RULE_WORDS[rule].tip} tone={tone(rule)} />;
}

type ListProps = {
  rules: readonly AiRuleView[];
  title: "In force" | "Waiting for approval";
  clientId: number;
  timeZone: string;
  may: (r: AiRuleView) => boolean; // approve (waiting) or replace (in force)
  replace?: { target: RuleTarget; documents: readonly RuleDocument[] };
};

// Task 37 (carry 3): a rule that opens drafting whose source changed, or whose licence term ended, is never shown as in force; Task 42d
// (ruling T42c-c): one whose licence ended says so (CHECKING_WORDS), as the owners' notice does.
// Rules as a list: each with its words, whose rule it is, the funder's sentence (confirmed by its recorder when the document's text is not
// stored), the funder's own disclosure words, its official page and dates; Approve for a waiting rule, Replace this rule for one in force,
// each only for those who may (the database checks again).
export function AiRuleList({ rules, title, clientId, timeZone, may, replace }: ListProps) {
  if (rules.length === 0) return null;
  const day = (iso: string) => dayIn(iso, timeZone);
  return (
    <div className="flex min-w-0 flex-col gap-2 border-t pt-4">
      <h3 className="text-sm font-semibold">{title}</h3>
      <ul aria-label={title} className="flex flex-col">
        {rules.map((r) => (
          <li key={r.id} className="flex min-w-0 flex-col gap-1.5 border-b py-3 first:pt-0 last:border-b-0 last:pb-0">
            <div className="flex flex-wrap items-center gap-2">
              {r.approvedAt && r.needsChecking
                ? <span className="text-sm font-medium text-warning">Recorded as {RULE_WORDS[r.rule].label}. {CHECKING_WORDS[r.licenceEnded ? "licence_ended" : "source_changed"]}</span>
                : <RuleChip rule={r.rule} />}
              <span className="text-sm text-muted-foreground">
                {r.level === "funder" ? `${r.funder ?? "The funder"}'s rule, for all its grants` : "Recorded by your agency for this grant"}
              </span>
            </div>
            {r.quote && <blockquote className="max-w-[75ch] text-sm [overflow-wrap:anywhere]">“{r.quote}”</blockquote>}
            {/* Gate 3A I-1: a rule from a link-only document is recorded with no quote; its link and its recorder are the evidence */}
            {r.attested && (
              <p className="text-sm text-muted-foreground">
                {r.quote
                  ? "This document's text is not stored, so the person who recorded the rule confirmed these words."
                  : "This document's text is not stored and none of its words are kept. The person who recorded the rule confirmed that it says this."}
              </p>
            )}
            {r.disclosureText && <p className="max-w-[75ch] text-sm [overflow-wrap:anywhere]">The funder&apos;s words for the disclosure: “{r.disclosureText}”</p>}
            <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
              Source: <SourceLink href={r.sourceUrl}>{host(r.sourceUrl)}</SourceLink> · Recorded {day(r.recordedAt)}
              {r.approvedAt ? ` · Approved ${day(r.approvedAt)}` : ` · Waiting for approval by ${r.level === "funder" ? "the platform owner" : "an owner or admin"}`}
            </p>
            {may(r) && (r.approvedAt === null
              ? <ApproveRule clientId={clientId} ruleId={r.id} label={RULE_WORDS[r.rule].label} />
              : replace && (
                <Collapsible title="Replace this rule" label={`Replace this rule: ${RULE_WORDS[r.rule].label}`} flat>
                  <AiRuleForm clientId={clientId} documents={replace.documents} replacing={r.id}
                    target={"funders" in replace.target ? { funders: replace.target.funders.filter((f) => f.id === r.funderId) } : replace.target}
                    name={`Replace the rule: ${RULE_WORDS[r.rule].label}`} savedWords="Replaced. The new rule is in force." />
                </Collapsible>
              ))}
          </li>
        ))}
      </ul>
    </div>
  );
}

// "Rule on AI-written text" on the Funder research page (spec §8.4, §15.10): the strictest rule in force for this grant and what it means for
// our work ("check required" until one is approved), the rules in force and those waiting, and Record this funder's AI rule (any member: a
// rule for this grant, from its own documents). An owner or admin approves or replaces this grant's rules; the platform owner approves the
// funder's here and replaces them on Sources, where their documents are offered. Task 26 (spec §8.4): while no rule is in force, a sentence on
// AI-written text that the research found (`suggestion`) is offered, filled in, to be checked and recorded.
export function AiRulePanel({ clientId, opportunityId, rules, documents, admin, operator, timeZone, suggestion = null }: {
  clientId: number;
  opportunityId: number;
  rules: { inForce: AiRuleView[]; waiting: AiRuleView[]; effective: AiUseRule | "not_stated"; stale: boolean; checking: string };
  documents: readonly RuleDocument[];
  admin: boolean;
  operator: boolean;
  timeZone: string;
  suggestion?: { documentId: number; quote: string } | null;
}) {
  const mayApprove = (r: AiRuleView) => (r.level === "funder" ? operator : admin);
  const mayReplace = (r: AiRuleView) => r.level === "grant" && admin;
  const target = { opportunityId };
  const offered = rules.inForce.length === 0 ? suggestion : null;
  return (
    <>
      {rules.effective === "not_stated" ? (
        <p className="text-sm font-medium">{NOT_RECORDED}</p>
      ) : rules.stale ? (
        <p className="text-sm font-medium text-warning">Recorded as {RULE_WORDS[rules.effective].label}. {rules.checking}. Check the funder&apos;s document, then record the rule again.</p>
      ) : (
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">In force for this grant: <RuleChip rule={rules.effective} /></p>
      )}
      <p className="text-sm text-muted-foreground">{SCOPE_WORDS[scopeOf(rules.stale ? "not_stated" : rules.effective)]}</p>
      <AiRuleList rules={rules.inForce} title="In force" clientId={clientId} timeZone={timeZone} may={mayReplace} replace={{ target, documents }} />
      <AiRuleList rules={rules.waiting} title="Waiting for approval" clientId={clientId} timeZone={timeZone} may={mayApprove} />
      {offered && (
        <p className="max-w-[75ch] text-sm [overflow-wrap:anywhere]">
          The research found this in the funder&apos;s documents: “{offered.quote}” Check it against the document, then record the rule it states.
        </p>
      )}
      {/* FR-3 (L34): who may replace the grant's rule in force does it with Replace this rule; Record is for a grant with none they can replace */}
      {!rules.inForce.some(mayReplace) && (
        <Collapsible title="Record this funder's AI rule" flat>
          <AiRuleForm clientId={clientId} target={target} documents={documents} name="Record this funder's AI rule"
            savedWords="Recorded. It waits for an owner's or admin's approval." suggested={offered ?? undefined} />
        </Collapsible>
      )}
    </>
  );
}
