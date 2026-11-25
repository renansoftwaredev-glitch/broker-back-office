import { Calculator } from "lucide-react";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { AppLink } from "@/components/app-link";
import { Section } from "@/components/contact-sections";
import { EmptyState } from "@/components/empty-state";
import { TermTip } from "@/components/grants/term-tip";
import { TestDataNote } from "@/components/grants/test-data-note";
import { NotInPlan } from "@/components/not-in-plan";
import { PageHeader } from "@/components/page-header";
import { Chip, type ChipTone } from "@/components/ui/chip";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { canManageBilling, getClient, getMemberRoles, parseId } from "@/lib/data/load";
import { getClientTeam } from "@/lib/data/team";
import { formatDateTime, formatMoney } from "@/lib/format";
import { plainText } from "@/lib/grants/search";
import { type BudgetFinding, checkBudget } from "@/lib/grants/writer/budget/check";
import { type BasisKind, BUDGET_CATEGORIES, type BudgetCategory, type BudgetLine, CATEGORY_LABELS, type FundingSource, sourceTotal, totalsOf } from "@/lib/grants/writer/budget/lines";
import { reconcile } from "@/lib/grants/writer/budget/reconcile";
import { itemsOf, refsOf } from "@/lib/grants/writer/contract/refs";
import { type SectionBody, SectionBodySchema } from "@/lib/grants/writer/draft/body";
import { getWriting, loadAiScope, loadBudget, loadPacket, loadResearchNote } from "@/lib/grants/writer/data";
import { BACK_STAGES } from "@/lib/grants/writer/guide/steps";
import { sourceViews } from "@/lib/grants/writer/sources";
import { namedFew } from "@/lib/grants/writer/status";
import { moduleOn } from "@/lib/plans/entitlements";
import { createServerSupabase } from "@/lib/supabase/server";
import { ResearchNote } from "../research-note";
import { SendBack } from "../stage-moves";
import { AddLine, ConfirmBudget, LineItem, type LineView, ProposalRequest, type SentenceOption, StartBudget } from "./budget-table";

type Props = PageProps<"/clients/[clientId]/grants/applications/[applicationId]/writing/budget">;

export async function generateMetadata({ params }: Props) {
  const { clientId, applicationId } = await params;
  const client = await getClient(parseId(clientId));
  const found = client.pack_key === "funding" ? await getWriting(client.id, parseId(applicationId)) : null;
  const title = plainText(found?.opportunity?.title ?? "");
  return { title: title ? `Budget: ${title}` : "Budget" };
}

// Global constraints, fixed words
const NOT_DRAFTING = "The budget can change only while the application is at drafting.";
const OLD_RESEARCH = "This budget was built on earlier research. Start a new budget on the new research to go on."; // ruling T14-d: staff rebuild
const PROPOSING = "A budget structure is being proposed. It appears here when it is ready, and you are told.";
const PROPOSAL_ERROR: Readonly<Record<string, string>> = {
  scope_refused: "A budget structure was not proposed: this funder's rule does not allow AI-written text, or it is not recorded yet. Add the lines by hand.",
  stale: "A budget structure was not proposed: the research changed while it was being made. Ask again once the new research is taken.",
  changed: "This budget changed while its structure was being proposed, so the proposal was not saved. Add the lines by hand.",
  too_large: "A budget structure was not proposed: the research for this budget is too large to send in one piece, so add the lines by hand.", // FW-f-d
};
const COULD_NOT = "A budget structure could not be proposed. Try again, or add the lines by hand.";
// fix round 1 (M5): no proposed structure unless the funder's rule allows AI-written text; why, as the section page says it
const HAND_ONLY = "Add the lines by hand. This funder's rule does not allow AI-written text.";
const PROPOSING_OLD = "A structure for this budget is still being proposed. Start the new budget once that ends."; // fix round 1 (M1)
const PROFESSIONAL = "A grant professional reviews every budget before the application is approved.";
const TIPS = {
  period: "A stretch of the grant, usually a year. Each line belongs to one.",
  request: "What the grant is asked to pay: every line paid by the grant, added up.",
  costShare: "What the applicant pays toward the project from its own money. It is not part of the request.",
  range: "The smallest and the largest award the funder's documents state.",
  justification: "The part of the application that explains each cost. A line no narrative sentence describes is explained there instead.",
};
const TONE: Readonly<Record<BudgetFinding["severity"], ChipTone>> = { critical: "danger", major: "warning", human_judgement: "neutral" };

const note = (children: ReactNode, tone: "warning" | "info" = "warning") => (
  <div role="note" className={`flex flex-col items-start gap-3 rounded-lg px-4 py-3 text-sm ${tone === "warning" ? "bg-warning-soft text-warning" : "bg-info-soft text-info"}`}>
    {children}
  </div>
);
const bodyOf = (raw: unknown): SectionBody => {
  const parsed = SectionBodySchema.safeParse(raw);
  return parsed.success ? parsed.data : { paragraphs: [] }; // stored bodies were checked on save
};
// a source's name for a chip: the words before its colon, at most 48 characters
const shortName = (label: string) => {
  const head = label.includes(":") ? label.slice(0, label.indexOf(":")) : label;
  return head.length > 48 ? `${head.slice(0, 47)}…` : head;
};

// The Budget page (grant writer Phase 4 Task 15, spec §12, §18): the lines by period and category with where each amount comes from, the
// totals, the checks with the funder's quoted rules, the reconciliation report against the narrative, and Confirm budget (the one primary
// action). People supply every amount; the model action (a proposed structure, after the spend question) shows only under full_drafting
// and only for an empty budget. Every total here is worked out from the lines the database holds; nothing typed is trusted. Gated as the
// Writing page: an application the viewer does not reach is the house 404.
export default async function BudgetPage({ params }: Props) {
  const { clientId, applicationId } = await params;
  const client = await getClient(parseId(clientId));
  if (client.pack_key !== "funding") notFound();
  if (!(await moduleOn(client.id, "grant_desk"))) return <NotInPlan clientId={client.id} canChange={canManageBilling(await getMemberRoles(), client.agency_id)} />;
  const found = await getWriting(client.id, parseId(applicationId));
  if (!found) notFound();
  const { app, proposal, input, sections, current } = found;
  const base = `/clients/${client.id}/grants/applications/${app.id}`;
  const writing = `${base}/writing`;
  const intro = "Build the application's budget line by line. People supply each amount; the page adds them up and checks them against the funder's rules.";
  if (!proposal || !input) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader back={{ href: writing, label: "Writing" }} title="Budget" intro={intro} />
        <EmptyState icon={Calculator} title="Writing has not started">Writing starts after the strategy brief is approved as Proceed.</EmptyState>
      </div>
    );
  }

  const supabase = await createServerSupabase();
  const [loaded, scope, roles, { fresh, note: changed }] = await Promise.all([loadBudget(supabase, app.workspace_id, proposal.id), loadAiScope(supabase, app.id), getMemberRoles(),
    loadResearchNote(supabase, found, base)]);
  const budget = loaded?.budget ?? null;
  const packet = await loadPacket(supabase, budget?.input_id ?? proposal.input_id);
  const confirmedBy = budget?.confirmed_by ? (await getClientTeam(client.id)).find((m) => m.userId === budget.confirmed_by)?.email ?? "a former team member" : null;
  const drafting = app.stage === "drafting";
  // delta review M1: the research is current as the Writing page reads it (inputCurrent): live research goes stale before newer is taken
  const proposalCurrent = fresh;
  const oldResearch = budget !== null && budget.input_id !== proposal.input_id;
  const requested = budget?.proposal_requested_at != null;
  const editable = drafting && proposalCurrent && !oldResearch && !requested;
  const full = scope.scope === "full_drafting";
  const header = (actions?: ReactNode) => (
    <PageHeader back={{ href: writing, label: "Writing" }} title="Budget" intro={intro} actions={actions}
      meta={budget && <span>Version {budget.version_no} · {budget.status === "confirmed" && budget.confirmed_at ? `Confirmed on ${formatDateTime(budget.confirmed_at, client.timezone)} by ${confirmedBy}` : "Draft"}</span>} />
  );
  if (!packet) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        {header()}
        <EmptyState icon={Calculator} title="This research cannot be read">{CODE_MESSAGES.GR100}</EmptyState>
      </div>
    );
  }

  const refs = sourceViews(packet, client.timezone);
  const facts = refsOf(packet).filter((r) => r.kind === "fact").map((r) => ({ key: r.key, label: r.label }));
  const quotes = packet.packet.requirements.budgetRules.map((r) => ({ key: `item:${r.id}`, label: r.text }));
  const options = { periods: budget?.periods ?? 1, facts, quotes };
  const quoteOf = (key: string | null) => (key === null ? null : (refs[key]?.cites.find((c) => c.quote)?.quote ?? refs[key]?.label ?? null));
  // the narrative as it stands: each section's current text, its sentences numbered as the editor shows them
  const texts = sections.flatMap((s) => (s.current_version_id === null ? [] : [{ id: s.id, title: s.title, body: bodyOf(current.get(s.current_version_id)?.body) }]));
  const sentences: SentenceOption[] = texts.flatMap((s) => {
    const all = s.body.paragraphs.flatMap((p) => p.sentences);
    return all.length === 0 ? [] : [{ sectionId: s.id, sectionTitle: s.title, sentences: all.map((x, i) => ({ id: x.id, n: i + 1, text: x.text })) }];
  });

  const rows = loaded?.lines ?? [];
  const lines: BudgetLine[] = rows.map((l) => ({
    id: l.id, period: l.period, category: l.category as BudgetCategory, quantityHundredths: l.quantity_hundredths, unitCostCents: l.unit_cost_cents,
    amountCents: l.amount_cents, fundingSource: l.funding_source as FundingSource, basisKind: l.basis_kind as BasisKind, basisRefKey: l.basis_ref_key,
    indirectBaseCategories: l.indirect_base_categories as BudgetCategory[] | null, indirectRateBp: l.indirect_rate_bp,
  }));
  const links = (loaded?.links ?? []).map((k) => ({ lineId: k.line_id, sectionId: k.section_id, sentenceId: k.sentence_id }));
  const rec = reconcile(lines, links, texts);
  const unexplained = new Set(rec.unlinkedLines);
  const views: LineView[] = rows.map((l) => ({
    id: l.id, period: l.period, category: l.category as BudgetCategory, description: l.description, quantityUnit: l.quantity_unit,
    quantityHundredths: l.quantity_hundredths, unitCostCents: l.unit_cost_cents, amountCents: l.amount_cents, fundingSource: l.funding_source as FundingSource,
    basisKind: l.basis_kind as BasisKind, basisRefKey: l.basis_ref_key,
    basisLabel: l.basis_kind === "quote" ? "Funder's rule" : l.basis_ref_key ? `Fact: ${shortName(refs[l.basis_ref_key]?.label ?? "confirmed")}` : null,
    indirectBaseCategories: l.indirect_base_categories as BudgetCategory[] | null, indirectRateBp: l.indirect_rate_bp, justification: l.justification,
    updatedAt: l.updated_at, proposed: l.author_kind === "model",
    links: links.filter((k) => k.lineId === l.id).map(({ sectionId, sentenceId }) => ({ sectionId, sentenceId })), explained: !unexplained.has(l.id),
  }));
  const describe = (id: number | null) => views.find((v) => v.id === id)?.description ?? "A line";

  const floor = packet.opportunity.awardFloorCents;
  const ceiling = packet.opportunity.awardCeilingCents;
  const findings = checkBudget(lines, { floorCents: floor, ceilingCents: ceiling, costSharing: packet.opportunity.costSharing, rules: itemsOf(packet.packet) });
  const request = sourceTotal(lines, "request");
  const share = sourceTotal(lines, "cost_share");
  const needAmount = views.filter((v) => v.amountCents === null || v.basisKind === "client_to_provide");
  const outside = findings.some((f) => f.kind === "outside_range");
  const confirmed = budget?.status === "confirmed";

  // spec §12.3, Task 14 M6: a compare against a rule is a check against its quote, never a plain "over" or "short"
  const checkWords = (f: BudgetFinding): ReactNode => {
    const quote = quoteOf(f.quoteRefKey);
    const against = (what: string) => <>Check {what} against the funder&apos;s rule: <q className="[overflow-wrap:anywhere]">{quote}</q></>;
    switch (f.kind) {
      // only once every line has its amount: before that a total is not yet the request (GR107 refuses first)
      case "outside_range": return needAmount.length > 0 ? null : `The total request, ${formatMoney(request)}, is outside the award range the funder states. Confirmation is refused until it is inside.`;
      case "cost_share_short": return quote ? against("the cost share") : "The grant requires cost share, and no line is cost share yet. A grant professional checks this.";
      case "rate_over_rule": return quote ? against(f.lineId === null ? "the total request" : `the rate of “${describe(f.lineId)}”`) : null;
      case "rule_named_category": return quote ? <>A grant professional reads this rule against the budget: <q className="[overflow-wrap:anywhere]">{quote}</q></> : null;
      case "indirect_unsourced": return `“${describe(f.lineId)}” needs its base categories and a rate from the funder's rule or the client's negotiated rate. A grant professional checks it.`;
      default: return null; // missing amounts are counted on their own line
    }
  };
  const listedFindings = findings.flatMap((f, i) => {
    const words = checkWords(f);
    return words === null ? [] : [{ key: `${f.kind}-${f.lineId ?? "all"}-${f.quoteRefKey ?? i}`, f, words }];
  });
  const range = floor === null && ceiling === null ? "The funder's documents we read state no award range, so the total request is not checked against one."
    : floor !== null && ceiling !== null ? `The funder states an award range from ${formatMoney(floor)} to ${formatMoney(ceiling)}.`
    : floor !== null ? `The funder states an award of at least ${formatMoney(floor)}.` : `The funder states an award of at most ${formatMoney(ceiling!)}.`;

  // the Flow: the next step names the lines still needing an amount, then the range, then the narrative links
  const next = !budget ? "Start the budget."
    : requested ? "Wait for the proposed structure."
    : rows.length === 0 ? (full ? "Add a line, or ask for a proposed structure." : "Add a line.")
    : confirmed ? "The budget is confirmed. The review comes next."
    : needAmount.length > 0 ? `Fill in the amounts marked for the client: ${namedFew(needAmount.map((v) => v.description))}.`
    : outside ? "Bring the total request inside the award range."
    : unexplained.size > 0 ? `Link each line to the sentence that explains it, or note that the budget justification explains it: ${namedFew(views.filter((v) => !v.explained).map((v) => v.description))}.`
    : "Confirm the budget.";

  const capWords = canManageBilling(roles, client.agency_id)
    ? <>This month&apos;s AI limit is reached, so no structure was proposed. <AppLink href={`/clients/${client.id}/settings/connections`}>Raise the limit</AppLink></>
    : "This month's AI limit is reached, so no structure was proposed. Ask an owner or admin.";
  const proposalError = !budget?.proposal_error ? null : budget.proposal_error === "cap_reached" ? capWords : (PROPOSAL_ERROR[budget.proposal_error] ?? COULD_NOT);
  const ids = budget ? { clientId: client.id, budgetId: budget.id } : null;
  const periods = [...new Set(views.map((v) => v.period))].sort((a, b) => a - b);
  const totals = totalsOf(lines);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {header(ids && editable && rows.length > 0 && !confirmed ? <ConfirmBudget {...ids} unexplained={views.filter((v) => !v.explained).map((v) => ({ id: v.id, description: v.description }))} /> : undefined)}
      <TestDataNote dataOrigin={input.data_origin} source="the grant research" />
      {/* fix wave FW-b: where the text can go back to drafting, the way back is here, with its note */}
      {!drafting && note(<>
        <p>{NOT_DRAFTING}</p>
        {BACK_STAGES.has(app.stage) && (app as Record<string, unknown>).prep_track !== "outside" && <SendBack clientId={client.id} applicationId={app.id} />}
      </>, "info")}
      {/* Phase 5 bridge B6 (fix round 1, I6): the Writing page's words and way */}
      {changed && <ResearchNote clientId={client.id} applicationId={app.id} note={changed} />}
      {/* fix round 1 (M1): no new budget while this one's proposal request is open (build-budget.ts finds a request's runs by time) */}
      {drafting && proposalCurrent && oldResearch && note(<><p>{OLD_RESEARCH}</p>{requested ? <p>{PROPOSING_OLD}</p> : <StartBudget clientId={client.id} applicationId={app.id} again />}</>)}
      {requested && note(PROPOSING, "info")}
      {!requested && proposalError && note(proposalError)}

      <Section id="status" title="Where it stands">
        <p className="text-sm font-medium">Next step: {next}</p>
        {budget && (
          <p className="text-sm tabular-nums">
            <TermTip term="Total request" tip={TIPS.request} />: {formatMoney(request)} · <TermTip term="Cost share" tip={TIPS.costShare} />: {formatMoney(share)} ·{" "}
            {budget.periods} <TermTip term={budget.periods === 1 ? "period" : "periods"} tip={TIPS.period} />
          </p>
        )}
      </Section>

      {!budget ? (
        <Section id="start" title="Start the budget">
          <p className="max-w-[70ch] text-sm">Choose how many periods the grant runs. Lines are added next, by hand or from a proposed structure.</p>
          {drafting && proposalCurrent ? <StartBudget clientId={client.id} applicationId={app.id} /> : <p className="meta">{drafting ? changed?.words : NOT_DRAFTING}</p>}
        </Section>
      ) : (
        <>
          <Section id="lines" title="Lines">
            {rows.length === 0 ? (
              <>
                <EmptyState icon={Calculator} title="No budget lines yet.">
                  {full ? "Add a line, or ask for a proposed structure." : "Add a line."}
                </EmptyState>
                {editable && (full ? <ProposalRequest {...ids!} />
                  : <p className="text-center text-sm">{scope.rule === "prohibited" || scope.rule === "no_substantial_ai" ? HAND_ONLY : CODE_MESSAGES.GR046}</p>)}
              </>
            ) : (
              periods.map((period) => (
                <div key={period} className="flex min-w-0 flex-col gap-4">
                  {budget.periods > 1 && <h3 className="text-base font-semibold">Period {period}</h3>}
                  {BUDGET_CATEGORIES.filter((c) => views.some((v) => v.period === period && v.category === c)).map((category) => (
                    <div key={category} className="flex min-w-0 flex-col gap-2">
                      <h3 className="text-sm font-semibold text-muted-foreground">{CATEGORY_LABELS[category]}{budget.periods > 1 && `, period ${period}`}</h3>
                      <ul className="flex min-w-0 flex-col">
                        {views.filter((v) => v.period === period && v.category === category).map((v) => (
                          <LineItem key={v.id} {...ids!} line={v} sections={sentences} editable={editable} {...options} />
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              ))
            )}
            {editable && <AddLine {...ids!} {...options} />}
          </Section>

          {rows.length > 0 && (
            <>
              <Section id="totals" title="Totals">
                <div className="min-w-0 overflow-x-auto">
                  <table className="w-full text-xs tabular-nums sm:text-sm">
                    <caption className="sr-only">Budget totals by period and category, worked out from the lines</caption>
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th scope="col" className="py-2 pr-3 font-medium">Category</th>
                        <th scope="col" className="py-2 pr-3 text-right font-medium">Request</th>
                        <th scope="col" className="py-2 pr-3 text-right font-medium">Cost share</th>
                        <th scope="col" className="py-2 text-right font-medium">Total</th>
                      </tr>
                    </thead>
                    {[...new Set(totals.map((t) => t.period))].map((period) => {
                      const of = totals.filter((t) => t.period === period);
                      const cell = (category: BudgetCategory, source: FundingSource) => of.find((t) => t.category === category && t.fundingSource === source)?.amountCents ?? 0;
                      const sum = (source?: FundingSource) => of.filter((t) => source === undefined || t.fundingSource === source).reduce((n, t) => n + t.amountCents, 0);
                      return (
                        <tbody key={period}>
                          {budget.periods > 1 && <tr><th scope="rowgroup" colSpan={4} className="pt-3 pb-1 text-left font-semibold">Period {period}</th></tr>}
                          {[...new Set(of.map((t) => t.category))].map((category) => (
                            <tr key={category} className="border-b">
                              <th scope="row" className="py-2 pr-3 text-left font-normal">{CATEGORY_LABELS[category]}</th>
                              <td className="py-2 pr-3 text-right">{formatMoney(cell(category, "request"))}</td>
                              <td className="py-2 pr-3 text-right">{formatMoney(cell(category, "cost_share"))}</td>
                              <td className="py-2 text-right">{formatMoney(cell(category, "request") + cell(category, "cost_share"))}</td>
                            </tr>
                          ))}
                          {budget.periods > 1 && (
                            <tr className="border-b font-medium">
                              <th scope="row" className="py-2 pr-3 text-left">Period {period} total</th>
                              <td className="py-2 pr-3 text-right">{formatMoney(sum("request"))}</td>
                              <td className="py-2 pr-3 text-right">{formatMoney(sum("cost_share"))}</td>
                              <td className="py-2 text-right">{formatMoney(sum())}</td>
                            </tr>
                          )}
                        </tbody>
                      );
                    })}
                    <tfoot>
                      <tr className="font-semibold">
                        <th scope="row" className="py-2 pr-3 text-left">Whole budget</th>
                        <td className="py-2 pr-3 text-right">{formatMoney(request)}</td>
                        <td className="py-2 pr-3 text-right">{formatMoney(share)}</td>
                        <td className="py-2 text-right">{formatMoney(request + share)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
                {needAmount.length > 0 && <p className="meta">Lines with no amount yet add nothing here.</p>}
              </Section>

              <Section id="checks" title="Checks">
                <p className="max-w-[70ch] text-sm"><TermTip term="Award range" tip={TIPS.range} />: {range}</p>
                <ul className="flex flex-col gap-2">
                  {needAmount.length > 0 && (
                    <li className="flex min-w-0 flex-wrap items-start gap-2 text-sm">
                      <Chip tone="danger">Blocks confirmation</Chip>
                      <span className="min-w-0 max-w-[70ch]">
                        {needAmount.length === 1 ? "1 line still needs" : `${needAmount.length} lines still need`} an amount and where it comes from.
                      </span>
                    </li>
                  )}
                  {listedFindings.map(({ key, f, words }) => (
                    <li key={key} className="flex min-w-0 flex-wrap items-start gap-2 text-sm">
                      <Chip tone={f.kind === "cost_share_short" ? "danger" : TONE[f.severity]}>
                        {f.kind === "outside_range" ? "Blocks confirmation" : f.severity === "major" ? "Check" : "For a grant professional"}
                      </Chip>
                      <span className="min-w-0 max-w-[70ch]">{words}</span>
                    </li>
                  ))}
                  {needAmount.length === 0 && listedFindings.length === 0 && <li className="text-sm">No check needs attention.</li>}
                </ul>
                <p className="meta">{PROFESSIONAL}</p>
              </Section>

              <Section id="reconciliation" title="Reconciliation with the narrative">
                <div className="flex flex-col gap-1.5">
                  <h3 className="text-sm font-semibold">Costs not explained in the narrative</h3>
                  {unexplained.size === 0 ? <p className="text-sm">None. A narrative sentence describes every line.</p> : (
                    <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
                      {views.filter((v) => !v.explained).map((v) => (
                        <li key={v.id} className="[overflow-wrap:anywhere]">
                          {`${v.description}, period ${v.period}${confirmed ? `: explained in the budget justification only. ${(budget.unlinked_notes as { lineId: number; note: string }[]).find((n) => n.lineId === v.id)?.note ?? ""}` : ""}`}
                        </li>
                      ))}
                    </ul>
                  )}
                  {unexplained.size > 0 && !confirmed && (
                    <p className="meta">Link each from its line above, or note at confirmation that the <TermTip term="budget justification" tip={TIPS.justification} /> explains it.</p>
                  )}
                </div>
                <div className="flex flex-col gap-1.5">
                  <h3 className="text-sm font-semibold">Amounts in the narrative that equal no line or total</h3>
                  {rec.untracedAmounts.length === 0 ? <p className="text-sm">None. Every amount the narrative states equals a line or a total.</p> : (
                    <ul className="flex list-disc flex-col gap-1 pl-5 text-sm tabular-nums">
                      {rec.untracedAmounts.map((a) => {
                        const s = sentences.find((x) => x.sectionId === a.sectionId);
                        const n = s?.sentences.find((x) => x.id === a.sentenceId)?.n;
                        return (
                          <li key={`${a.sectionId}-${a.sentenceId}-${a.amountCents}`}>
                            <AppLink href={`${writing}/sections/${a.sectionId}`}>{s?.sectionTitle ?? "A section"}</AppLink>, sentence {n ?? a.sentenceId}: {formatMoney(a.amountCents)}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
                {(share > 0 || packet.opportunity.costSharing) && (
                  <div className="flex flex-col gap-1.5">
                    <h3 className="text-sm font-semibold">Cost share</h3>
                    <p className="max-w-[70ch] text-sm tabular-nums">
                      {share === 0 ? "No line is cost share yet." : needAmount.length > 0 ? `${formatMoney(share)} so far. Its share of the whole project is worked out once every line has its amount.` : `${formatMoney(share)} of a whole project of ${formatMoney(request + share)} (${(Math.round((share * 1000) / (request + share)) / 10).toLocaleString("en-US")} percent of the project).`}
                      {" "}{packet.packet.requirements.budgetRules.filter((r) => r.value?.kind === "cost_share").map((r) => quoteOf(`item:${r.id}`)).filter(Boolean).map((q, i) => (
                        <span key={i}>The funder&apos;s rule: <q>{q}</q> </span>
                      ))}
                    </p>
                  </div>
                )}
              </Section>
            </>
          )}
        </>
      )}
    </div>
  );
}
