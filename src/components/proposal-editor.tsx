"use client";

import { useRouter } from "next/navigation";
import { type ChangeEvent, type FormEvent, type ReactNode, useId, useState } from "react";
import { flushSync } from "react-dom";
import { LinkOnce } from "@/components/proposal-link";
import { ProposalView } from "@/components/proposal-view";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { saveProposalDraft, sendProposal } from "@/lib/actions/proposals";
import { applyAuditToDraft, type AuditForProposal } from "@/lib/business-audit/for-proposal";
import { plural } from "@/lib/format";
import { estimateRestsOnAssumption, type RoiInput } from "@/lib/packs/schema";
import { buildProposal, renderedEstimates } from "@/lib/proposals/build";
import { CATALOG, prefillCents, priceLabel } from "@/lib/proposals/catalog";
import type { DraftTool, ProposalDraft, RoiPack } from "@/lib/proposals/draft";
import { typedCents } from "@/lib/proposals/figure";
import { resolveInputs, usd, type ResolvedInput } from "@/lib/proposals/figures";
import { parseFormula } from "@/lib/proposals/formula";
import { MODULE_KEYS, MODULES, type ModuleKey } from "@/lib/proposals/modules";
import { centsToText, DEFAULT_OFFER, NO_PROMISES, type AgencyOffer } from "@/lib/proposals/offer";
import { usdExact } from "@/lib/proposals/plan-keys";
import { sentMessage } from "@/lib/proposals/status";
import { addDays } from "@/lib/time";

const OTHER = "other";
const MAX_TOOLS = 30;
const SUFFIX: Record<RoiInput["unit"], string> = { share: " (%)", money: " ($)", count: "", hours: "" };
const GROUPS = [...new Set(CATALOG.map((row) => row.group))].map((group) => ({ group, rows: CATALOG.filter((row) => row.group === group) }));
const blankTool = (): DraftTool => ({ catalog_id: null, name: "", plan: "", quantity: 1, monthly: null, modules: [] });
const noCite = () => 0;
// A whole-number field, blank while it is being retyped: 0 is never a valid count here, so blank stands for it.
const wholeText = (n: number): string => (n === 0 ? "" : String(n));
const wholeValue = (text: string): number => (text === "" ? 0 : Number(text));

type Props = {
  clientId: number;
  opportunityId: number;
  proposalId: number | null;
  initial: ProposalDraft;
  // The stored draft did not pass draftSchema, so `initial` is a fresh prefill that is not saved anywhere.
  storedInvalid: boolean;
  packs: RoiPack[];
  offer: AgencyOffer | null;
  agencyName: string;
  today: string;
  // Task 25: Trifecta's Stripe account is set up, so a send can add "Pay the setup fee"
  cardPayments?: boolean;
  // Audit Task 14: the reviewed audit the saved draft uses (null: none, or it no longer reads), and the newest reviewed audit of the deal's
  // business with its review day in words, which "Use audit findings" applies. Both read through row-level security by the page.
  audit?: AuditForProposal | null;
  latestAudit?: { audit: AuditForProposal; reviewed: string } | null;
};

// The proposal editor (spec §3). The draft is sent as typed; the preview is built from it with the same builder and view as a send and the
// public page, so what is shown is what would be sent. Each field's id is its path in the save action's input ("draft.note"), so a field
// error lands under the right field; the builder's own figure errors show as the person types.
export function ProposalEditor({ clientId, opportunityId, proposalId, initial, storedInvalid, packs, offer, agencyName, today, cardPayments = false, audit: savedAudit = null, latestAudit = null }: Props) {
  const router = useRouter();
  // Destructured: the lint rule reads any property of an object that holds a ref as a ref read.
  const { formRef: saveForm, busy: saving, error: saveError, fieldErrors: saveErrors, submit: submitSave } = useSubmit();
  const { formRef: sendForm, busy: sending, error: sendError, fieldErrors: sendErrors, submit: submitSend } = useSubmit();
  const [draft, setDraft] = useState(initial);
  const [savedDraft, setSavedDraft] = useState<ProposalDraft | null>(storedInvalid ? null : initial);
  const [savedId, setSavedId] = useState<number | null>(null);
  const [saved, setSaved] = useState(false);
  // Field errors name tool rows by position, so after a removal the last save's tool errors are hidden until the next save.
  const [rowsMoved, setRowsMoved] = useState(false);
  const [validUntil, setValidUntil] = useState(() => addDays(today, offer?.terms.validity_days ?? 30));
  const [sent, setSent] = useState<{ version: number; link: string | null; earlier_link: "on" | "off" | null } | null>(null);
  const [takePayment, setTakePayment] = useState(false);
  const [audit, setAudit] = useState(savedAudit);
  const [auditStatus, setAuditStatus] = useState("");

  const id = savedId ?? proposalId;
  const busy = saving || sending;
  const pack = packs.find((p) => p.key === draft.pack_key) ?? null;
  const built = buildProposal({ number: id ?? 0, draft, pack, offer, agencyName, catalog: CATALOG, modules: MODULES, today, audit });
  // The send uses the saved draft, so a change must be saved first (and a proposal exists only once saved).
  const unsaved = id === null || savedDraft === null || JSON.stringify(draft) !== JSON.stringify(savedDraft);
  const sendBlock = unsaved ? "Save your changes before sending" : (built.blockers[0] ?? null);
  // Task 25: Option A's setup fee, which the payment button takes (a proposal with options only)
  const setupFee = built.content?.options?.a.prices.setup_all ?? 0;
  const canPay = cardPayments && setupFee > 0;

  // PG8: each input as it stands (the prospect's figure or the pack's), and the pack's benchmarks for the hints.
  const inputs: Map<string, ResolvedInput> = pack ? resolveInputs(pack.roi, draft.figures, noCite).inputs : new Map();
  const benchmarks: Map<string, ResolvedInput> = pack ? resolveInputs(pack.roi, {}, noCite).inputs : new Map();
  const wageAssumed = inputs.get("cost_per_hour")?.basis === "assumption";
  // FC25: V evidence is cited and business evidence is the prospect's own figure; both are shown to the prospect.
  const unverified = (pack?.roi.estimates ?? []).filter((est) => est.why_basis === "assumption");
  // PG5b: an estimate on one of our assumptions stays out unless switched on. PG3: so does a time value in dollars on our assumed wage.
  const assumed = renderedEstimates(pack?.roi.estimates ?? []).flatMap((est) => {
    const rests = estimateRestsOnAssumption(est, [...inputs.values()]);
    const time = est.section === "time";
    const dollars = time && wageAssumed && draft.show_wage;
    if (!rests && !dollars) return [];
    const asks = parseFormula(est.formula).names.filter((key) => inputs.get(key)?.basis === "assumption");
    if (time && wageAssumed) asks.push("cost_per_hour");
    return [{ est, rests, dollars, asks }];
  });

  function edit(change: (d: ProposalDraft) => void) {
    setSaved(false);
    setDraft((current) => {
      const d = structuredClone(current);
      change(d);
      return d;
    });
  }
  // Adds or removes a tool row, puts it on screen at once, then moves focus to the element with the id `focus`.
  function moveRows(change: (d: ProposalDraft) => void, focus: string, removed = false) {
    flushSync(() => {
      if (removed) setRowsMoved(true);
      edit(change);
    });
    document.getElementById(focus)?.focus();
  }
  type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
  const field = (path: string, value: string, set: (d: ProposalDraft, text: string) => void, live?: string) => ({
    id: `draft.${path}`,
    value,
    error: (rowsMoved && path.startsWith("tools.") ? undefined : saveErrors[`draft.${path}`]) ?? (live === undefined ? undefined : built.figureErrors[live]),
    onChange: (event: ChangeEvent<Field>) => {
      const text = event.target.value;
      edit((d) => set(d, text));
    },
  });
  const figure = (key: string) =>
    field(`figures.${key}.value`, draft.figures[key]?.value ?? "", (d, text) => {
      if (text === "") delete d.figures[key]; // blank keeps the benchmark
      else d.figures[key] = { value: text, basis: "business" };
    }, key);
  const benchmarkHint = (key: string): string => {
    const text = benchmarks.get(key)?.benchmark;
    return !text || text === "Set per client" ? "No benchmark. Enter their figure." : `Benchmark if left blank: ${text}`;
  };
  const question = (key: string) => `What is their figure for ${(inputs.get(key)?.label ?? key).toLowerCase()}?`;

  // Audit Task 14 (spec §10.2): the audit's gaps lead as What we found and every tool it saw joins Current tools, up to the draft's cap,
  // saying so when the cap leaves some out (EN406); saved with the draft. AR-5: a readiness part fills a blank staff hours and wage, and the
  // status names the fields it filled (fix round 1, M2).
  function applyAudit(latest: AuditForProposal) {
    const { draft: next, leftOut } = applyAuditToDraft(draft, latest, CATALOG);
    setAudit(latest);
    const full = leftOut > 0 ? ` ${plural(leftOut, "tool")} it saw ${leftOut === 1 ? "was" : "were"} not added: a proposal lists at most ${MAX_TOOLS} tools.` : "";
    const filled = [next.staff_hours !== draft.staff_hours && "the staff hours", next.figures.cost_per_hour !== draft.figures.cost_per_hour && "the hourly wage"].filter(Boolean);
    const fromInterview = filled.length > 0 ? ` Filled in ${filled.join(" and ")} from the owner interview.` : "";
    setAuditStatus(`Added ${plural(next.audit!.found.length, "finding")} and ${plural(next.tools.length - draft.tools.length, "tool")} from the audit.${full}${fromInterview} Save to keep them.`);
    moveRows((d) => {
      d.audit = next.audit;
      d.tools = next.tools;
      d.staff_hours = next.staff_hours;
      d.figures = next.figures;
    }, "stop-audit");
  }
  function stopAudit() {
    setAuditStatus("The audit findings are left out. Save to keep this.");
    moveRows((d) => { d.audit = null; }, latestAudit ? "use-audit" : "draft.pack_key");
  }

  async function onSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(false);
    setRowsMoved(false);
    const submitted = draft;
    const result = await submitSave(() => saveProposalDraft({ client_id: clientId, opportunity_id: opportunityId, draft: submitted }));
    if (!result) return;
    setSavedId(result.id);
    setSavedDraft(submitted);
    setSaved(true);
    router.refresh();
  }

  async function onSend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (id === null || sendBlock !== null) return;
    setSent(null); // a link shown after an earlier send is not shown again
    const result = await submitSend(() => sendProposal({ proposal_id: id, valid_until: validUntil, ...(canPay && takePayment && { take_payment: true }) }));
    if (!result) return;
    setSent(result);
    router.refresh();
  }

  const plans = (offer ?? DEFAULT_OFFER).plans;
  const testHint = 'Shown under "See it working" only when the date and both counts are filled.';

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 xl:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-6">
        <form ref={saveForm} method="post" onSubmit={onSave} noValidate className="flex flex-col gap-6">
          {savedDraft === null && storedInvalid && (
            <p className="card p-4 text-sm font-medium">The saved draft could not be read, so the form was filled in from the deal again. Save to keep it.</p>
          )}
          <Group legend="Prepared for">
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField label="Business name" autoComplete="off" maxLength={200} {...field("prepared_for.business", draft.prepared_for.business, (d, v) => { d.prepared_for.business = v; })} />
              <TextField label="Person's name" autoComplete="off" maxLength={200} {...field("prepared_for.person", draft.prepared_for.person, (d, v) => { d.prepared_for.person = v; })} />
            </div>
          </Group>

          {(latestAudit || draft.audit) && (
            <Group legend="Business check" hint="A reviewed audit of this business: its gaps lead the proposal as What we found, each with its proof, and the tools it saw join Current tools.">
              {draft.audit && (
                <p className="text-sm">
                  {built.content?.found ? `Using ${plural(built.content.found.items.length, "finding")} from the audit.` : "The audit findings this draft uses cannot be read now."}
                </p>
              )}
              <div className="flex flex-wrap gap-3">
                {latestAudit && draft.audit?.id !== latestAudit.audit.id && (
                  <Button id="use-audit" type="button" variant="outline" size="sm" onClick={() => applyAudit(latestAudit.audit)}>
                    {`Use audit findings (reviewed ${latestAudit.reviewed})`}
                  </Button>
                )}
                {draft.audit && (
                  <Button id="stop-audit" type="button" variant="outline" size="sm" onClick={stopAudit}>Stop using the audit findings</Button>
                )}
              </div>
              <p role="status" className="text-sm">{auditStatus}</p>
            </Group>
          )}

          <div className="card grid gap-4 p-5 sm:grid-cols-2">
            <SelectField
              label="Industry"
              {...field("pack_key", draft.pack_key ?? "", (d, v) => {
                const next = packs.find((p) => p.key === v) ?? null;
                const keys = new Set(next?.roi.inputs.map((i) => i.key));
                d.pack_key = next?.key ?? null;
                d.figures = Object.fromEntries(Object.entries(d.figures).filter(([key]) => keys.has(key)));
                d.show_estimates = {}; // another industry's estimates: each is switched on again on purpose
              })}
            >
              {draft.pack_key === null && <option value="">Choose an industry</option>}
              {packs.map((p) => (
                <option key={p.key} value={p.key}>{p.name}</option>
              ))}
            </SelectField>
            <TextField
              label="Locations"
              type="number"
              min={1}
              max={100}
              autoComplete="off"
              {...field("locations", wholeText(draft.locations), (d, v) => { d.locations = wholeValue(v); })}
            />
          </div>

          {pack && (
            <Group legend="Business figures" hint="Their own figures. A blank field uses the benchmark under it, labelled as ours.">
              <div className="grid gap-4 sm:grid-cols-2">
                {pack.roi.inputs
                  .filter((input) => input.key !== "cost_per_hour")
                  .map((input) => (
                    <TextField key={input.key} label={`${input.label}${SUFFIX[input.unit]}`} inputMode="decimal" autoComplete="off" hint={benchmarkHint(input.key)} {...figure(input.key)} />
                  ))}
              </div>
            </Group>
          )}

          {/* PG16: a need's reason from evidence that is not verified is for the team only; the proposal shows "No published figure yet". */}
          {unverified.length > 0 && (
            <Group legend="Needs without a published figure" hint='The proposal shows "No published figure yet" as the reason for each of these.'>
              <ul className="flex flex-col gap-3 text-sm">
                {unverified.map((est) => (
                  <li key={est.key}>
                    <span className="font-medium">{`${est.need}: `}</span>
                    {est.why}
                    {/* EN405, re-review R-3: a reason read on a software vendor's own page is true to say so; it is not unverified */}
                    <span className="meta block">{`Not shown to the prospect: ${est.why_research_basis === "vendor" ? "a vendor's own figure, so not cited" : "source not verified"}`}</span>
                  </li>
                ))}
              </ul>
            </Group>
          )}

          <Group legend="Your team">
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="Staff hours a month on phones and follow-up"
                inputMode="decimal"
                autoComplete="off"
                {...field("staff_hours", draft.staff_hours, (d, v) => { d.staff_hours = v; }, "staff_hours")}
              />
              {inputs.has("cost_per_hour") && <TextField label="Hourly wage ($)" inputMode="decimal" autoComplete="off" hint={benchmarkHint("cost_per_hour")} {...figure("cost_per_hour")} />}
              <TextField
                label="Gross margin (%) (optional)"
                inputMode="decimal"
                autoComplete="off"
                {...field("gross_margin", draft.gross_margin, (d, v) => { d.gross_margin = v; }, "gross_margin")}
              />
            </div>
            <Check
              id="draft.show_wage"
              label="Show the hourly wage in the proposal"
              hint="Off: the proposal shows hours only, so nobody can work the wage out from a dollar figure."
              checked={draft.show_wage}
              onChange={(on) => edit((d) => { d.show_wage = on; })}
            />
          </Group>

          {assumed.length > 0 && (
            <Group
              legend="Estimates on our assumptions"
              hint='Each of these uses a figure we assumed, so the proposal leaves it out. Ask the questions and enter the answers above, or show the estimate labelled "Assumption".'
            >
              {assumed.map(({ est, rests, dollars, asks }) => {
                const shown = draft.show_estimates[est.key] === true;
                return (
                  <div key={est.key} className="flex flex-col gap-2 border-t pt-4">
                    <Check
                      id={`draft.show_estimates.${est.key}`}
                      label={
                        !rests
                          ? `Show the dollar value of "${est.need}" on our assumed hourly wage`
                          : `Show "${est.need}"${dollars ? " and its dollar value on our assumed hourly wage" : ""}`
                      }
                      checked={shown}
                      onChange={(on) => edit((d) => {
                        if (on) d.show_estimates[est.key] = true;
                        else delete d.show_estimates[est.key];
                      })}
                    />
                    {!shown && asks.length > 0 && (
                      <div className="text-sm">
                        <p className="font-medium">Questions to ask</p>
                        <ul className="mt-1 list-disc pl-5">
                          {asks.map((key) => (
                            <li key={key}>
                              <a href={`#draft.figures.${key}.value`} className="inline-flex min-h-6 items-center rounded-sm underline underline-offset-4 hover:no-underline">{question(key)}</a>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                );
              })}
            </Group>
          )}

          <Group legend="Current tools" hint="Quantity counts users or seats, so it stays 1 for a tool priced per account.">
            {draft.tools.map((tool, i) => {
              const row = tool.catalog_id === null ? null : (CATALOG.find((r) => r.id === tool.catalog_id) ?? null);
              const prefill = row ? prefillCents(row) : null;
              const unit = tool.monthly === null ? prefill : typedCents(tool.monthly);
              const locked = row !== null && !row.per_user && tool.quantity === 1;
              const at = `tools.${i}`;
              const tools = (d: ProposalDraft) => d.tools;
              const priceHint =
                tool.monthly !== null
                  ? "Their own figure."
                  : row && prefill !== null
                    ? `${priceLabel(row)}, checked ${row.checked}. Change it to use their own figure.`
                    : row
                      ? "Price not checked: enter what they pay." // EN406: a tool the catalog has no price for that we can cite
                      : "Your figure needed: there is no price we can cite.";
              return (
                <Row key={i} legend={`Tool ${i + 1}`}>
                  <SelectField
                    label="Tool"
                    {...field(`${at}.catalog_id`, tool.catalog_id ?? OTHER, (d, v) => {
                      const pick = CATALOG.find((r) => r.id === v) ?? null;
                      tools(d)[i] = { ...blankTool(), catalog_id: pick?.id ?? null, quantity: pick && !pick.per_user ? 1 : tools(d)[i]!.quantity };
                    })}
                  >
                    {GROUPS.map(({ group, rows }) => (
                      <optgroup key={group} label={group}>
                        {rows.map((r) => (
                          <option key={r.id} value={r.id}>{`${r.tool}, ${r.plan}`}</option>
                        ))}
                      </optgroup>
                    ))}
                    <option value={OTHER}>Other (type it in)</option>
                  </SelectField>
                  {row === null && (
                    <div className="grid gap-4 sm:grid-cols-3">
                      <TextField label="Tool name" autoComplete="off" maxLength={120} {...field(`${at}.name`, tool.name, (d, v) => { tools(d)[i]!.name = v; })} />
                      <TextField label="Plan" autoComplete="off" maxLength={120} {...field(`${at}.plan`, tool.plan, (d, v) => { tools(d)[i]!.plan = v; })} />
                      <SelectField label="Replaced by" {...field(`${at}.modules`, tool.modules[0] ?? "", (d, v) => { tools(d)[i]!.modules = v ? [v as ModuleKey] : []; })}>
                        <option value="">Stays (no module)</option>
                        {MODULE_KEYS.map((key) => (
                          <option key={key} value={key}>{MODULES[key].name}</option>
                        ))}
                      </SelectField>
                    </div>
                  )}
                  <div className="grid items-start gap-4 sm:grid-cols-3">
                    <TextField
                      label="Quantity"
                      type="number"
                      min={1}
                      max={500}
                      autoComplete="off"
                      disabled={locked}
                      hint={row && !row.per_user ? "Priced per account" : undefined}
                      {...field(`${at}.quantity`, wholeText(tool.quantity), (d, v) => { tools(d)[i]!.quantity = wholeValue(v); })}
                    />
                    <TextField
                      label="Monthly cost per unit ($)"
                      inputMode="decimal"
                      autoComplete="off"
                      hint={priceHint}
                      {...field(`${at}.monthly`, tool.monthly ?? (prefill === null ? "" : centsToText(prefill)), (d, v) => { tools(d)[i]!.monthly = v; })}
                    />
                    <p aria-live="polite" className="text-sm font-medium tabular-nums sm:mt-8">{unit === null ? "Your figure needed" : `${usd(unit * tool.quantity)} a month`}</p>
                  </div>
                  <div className="flex flex-wrap gap-3">
                    {row && prefill !== null && tool.monthly !== null && (
                      <Button type="button" variant="outline" size="sm" onClick={() => edit((d) => { tools(d)[i]!.monthly = null; })}>Use the catalog price</Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      // The next row takes this one's place; with none after it, focus goes to "Add a tool".
                      onClick={() => moveRows((d) => { tools(d).splice(i, 1); }, i < draft.tools.length - 1 ? `draft.${at}.catalog_id` : "add-tool", true)}
                    >
                      {`Remove tool ${i + 1}`}
                    </Button>
                  </div>
                </Row>
              );
            })}
            {draft.tools.length < MAX_TOOLS && (
              <div>
                <Button id="add-tool" type="button" variant="outline" size="sm" onClick={() => moveRows((d) => { d.tools.push(blankTool()); }, `draft.tools.${draft.tools.length}.catalog_id`)}>
                  Add a tool
                </Button>
              </div>
            )}
          </Group>

          <Group legend="Missed-call test (optional)" hint={testHint}>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="Test date"
                type="date"
                max={today}
                {...field("missed_call_test.date", draft.missed_call_test.date, (d, v) => { d.missed_call_test.date = v; }, "missed_call_test.date")}
              />
              <TextField label="Calls placed" inputMode="numeric" autoComplete="off" {...field("missed_call_test.placed", draft.missed_call_test.placed, (d, v) => { d.missed_call_test.placed = v; })} />
              <TextField label="Calls answered" inputMode="numeric" autoComplete="off" {...field("missed_call_test.answered", draft.missed_call_test.answered, (d, v) => { d.missed_call_test.answered = v; })} />
              <TextField
                label="Recording link"
                type="url"
                autoComplete="off"
                {...field("missed_call_test.recording_url", draft.missed_call_test.recording_url, (d, v) => { d.missed_call_test.recording_url = v; })}
              />
            </div>
          </Group>

          <Group legend="Options">
            <SelectField label="Option A plan" {...field("option_a", draft.option_a, (d, v) => { d.option_a = v === "complete" ? "complete" : "growth"; })}>
              <option value="growth">{plans.growth.name || "Growth"}</option>
              <option value="complete">{plans.complete.name || "Complete"}</option>
            </SelectField>
            <Check
              id="draft.include_options"
              label="Include your options"
              hint="Off: a business breakdown with no prices."
              checked={draft.include_options}
              onChange={(on) => edit((d) => { d.include_options = on; })}
            />
          </Group>

          <div className="card p-5">
            <TextAreaField label="Note" maxLength={600} hint={NO_PROMISES} {...field("note", draft.note, (d, v) => { d.note = v; })} />
          </div>

          <FormError id="proposal-save-error" message={saveError} />
          <div className="flex items-center gap-3">
            <Button type="submit" disabled={busy}>Save proposal</Button>
            <p role="status" className="text-sm">{saved ? "Saved." : ""}</p>
          </div>
        </form>

        <section aria-labelledby="send-heading" className="card flex flex-col gap-4 p-5">
          <h2 id="send-heading" className="section-title">Send</h2>
          <div className="text-sm">
            <p className="font-medium">Before you send</p>
            <ul aria-label="Before you send" className="mt-1 list-disc pl-5">
              {built.blockers.map((b, i) => (
                <li key={`b${i}`}><span className="font-medium">Fix:</span> {b}</li>
              ))}
              {built.warnings.map((w, i) => (
                <li key={`w${i}`}><span className="font-medium">Check:</span> {w}</li>
              ))}
              {built.blockers.length + built.warnings.length === 0 && <li>Nothing to fix.</li>}
            </ul>
          </div>
          <form ref={sendForm} method="post" onSubmit={onSend} noValidate className="flex flex-col gap-4">
            <TextField
              label="Valid until"
              id="valid_until"
              type="date"
              min={today}
              max={addDays(today, 90)}
              value={validUntil}
              onChange={(event) => setValidUntil(event.target.value)}
              hint="The prices and the link last to the end of this day, in the client's time zone. Up to 90 days ahead."
              error={sendErrors.valid_until}
            />
            {canPay && (
              <Check
                id="take_payment"
                label={`Add a 'Pay the setup fee' button (${usdExact(setupFee)})`}
                hint="Option A's setup fee. The prospect pays on Stripe's page, and the deal moves to Won when it is paid."
                checked={takePayment}
                onChange={setTakePayment}
              />
            )}
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={busy || sendBlock !== null} aria-describedby={sendBlock ? "send-block" : undefined}>Send proposal</Button>
              {sendBlock && <p id="send-block" className="text-sm">{sendBlock}</p>}
            </div>
            <FormError id="proposal-send-error" message={sendError} />
            <p role="status" className="text-sm">{sent ? sentMessage(sent.version, sent.earlier_link) : ""}</p>
            {sent?.link && <LinkOnce path={sent.link} />}
          </form>
        </section>
      </div>

      <section aria-label="Preview" className="light min-w-0 rounded-lg border bg-background text-foreground xl:sticky xl:top-4 xl:max-h-[calc(100dvh-2rem)] xl:overflow-y-auto">
        {built.content ? <ProposalView content={built.content} validUntil={validUntil} embedded="preview-" /> : <p className="p-5 text-sm">Choose an industry to see the preview.</p>}
      </section>
    </div>
  );
}

// One card per part of the form; the legend names it, and the hint (when there is one) is read with it.
function Group({ legend, hint, children }: { legend: string; hint?: string; children: ReactNode }) {
  const hintId = useId();
  return (
    <div className="card p-5">
      <fieldset aria-describedby={hint ? hintId : undefined} className="flex min-w-0 flex-col gap-4">
        <legend className="section-title mb-3">{legend}</legend>
        {hint && <p id={hintId} className="meta">{hint}</p>}
        {children}
      </fieldset>
    </div>
  );
}

// A numbered row ("Tool 2"), so a screen reader hears which row a repeated label belongs to.
function Row({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <div className="border-t pt-4">
      <fieldset className="flex min-w-0 flex-col gap-4">
        <legend className="mb-3 text-sm font-medium text-muted-foreground">{legend}</legend>
        {children}
      </fieldset>
    </div>
  );
}

function Check({ id, label, hint, checked, onChange }: { id: string; label: string; hint?: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="flex min-h-6 w-fit items-center gap-2 text-sm font-medium">
        <input id={id} type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} aria-describedby={hint ? `${id}-hint` : undefined} className="size-4" />
        {label}
      </label>
      {hint && <p id={`${id}-hint`} className="meta">{hint}</p>}
    </div>
  );
}
