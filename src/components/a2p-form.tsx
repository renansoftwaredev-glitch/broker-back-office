"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useCallback, useEffect, useId, useState } from "react";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { type A2pView, attachTwilioNumbers, loadA2p, markA2pStepDone, saveA2pForm, setA2pStatusByHand, submitA2p } from "@/lib/actions/connections";
import {
  A2P_LABELS,
  type A2pDraft,
  type A2pField,
  type A2pProblem,
  BRAND_TYPE_WORDS,
  BRAND_TYPES,
  BUSINESS_TYPES,
  COMPANY_TYPE_WORDS,
  COMPANY_TYPES,
  feeLine,
  feeNotes,
  RESTRICTED,
  type Restricted,
  STEP_WORDS,
  USE_CASE_WORDS,
  USE_CASES,
} from "@/lib/connectors/twilio/a2p-checks";

// The A2P section of the Twilio card (engine Task 29), for owners and admins. The form opens filled with what Trifecta holds, an example
// under each field; "Save and check" saves it and lists what carriers would reject, in words with the carrier code; the fees come before the
// one Submit, which needs their line ticked; then each step is done in Twilio's Console (EN123) with a Copy button per value and "I did
// this" with the SID Twilio showed. A rejection lists each code with its meaning and fix; "Fix and resubmit" reopens only the fields those
// codes name. Staff see the status in words on the card (connections-panel.tsx) and nothing here.

const EXAMPLES: Partial<Record<A2pField, string>> = {
  legal_name: "Exactly as on the IRS letter (CP-575 or 147C), for example Acme Heating LLC.",
  ein: "On the IRS letter (CP-575 or 147C), for example 12-3456789. Not a D-U-N-S number.",
  ein_issued_on: "Optional: the date on the IRS letter. A new EIN can take 30 to 90 days to reach the records carriers check.",
  stock_ticker: "For example ACME.",
  stock_exchange: "For example NASDAQ.",
  brand_contact_email: "A person there gets Twilio's verification email, for example legal@acmeheating.com.",
  industry: "The closest match in Twilio's list, for example Construction.",
  website: "For example https://acmeheating.com",
  privacy_url: "For example https://acmeheating.com/privacy. It must say mobile numbers are not shared or sold.",
  terms_url: "For example https://acmeheating.com/terms",
  street: "As on the IRS letter, for example 123 Main St.",
  region: "For example IL.",
  postal_code: "For example 60601.",
  rep_first_name: "A person at the business, for example the owner.",
  rep_title: "For example Owner.",
  rep_email: "On the business's own domain, for example ana@acmeheating.com.",
  rep_phone: "With the country code, for example +13125550100.",
  mobile: "A US or Canadian mobile, not a Twilio number. Twilio texts it a code to confirm; it can be used for at most three registrations ever.",
  description: "Who sends the texts, who gets them and why, for example: Acme Heating texts customers who booked a repair: confirmations, reminders and replies.",
  message_flow:
    "Where and how people agree, with the exact wording, for example: Customers tick an unticked box on https://acmeheating.com/book that says \"Acme Heating may text me about my visit. Message frequency varies. Message and data rates may apply. Reply STOP to opt out, HELP for help.\"",
  help_message: "Names the business and gives a phone number or an email, for example: Acme Heating: for help, call +13125550100.",
  stop_message: "Names the business, for example: Acme Heating: you will not get any more texts from us. Reply START to get them again.",
};
const TEXT_AREAS: A2pField[] = ["description", "message_flow", "help_message", "stop_message"];
const SAMPLE_HINT = "Real texts that name the business; put the parts that change in brackets, for example: Acme Heating: your visit is on [date]. Reply STOP to opt out.";

export function A2pSection({ clientId }: { clientId: number }) {
  const [view, setView] = useState<A2pView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [fixing, setFixing] = useState(false);
  const errorId = useId();
  const reload = useCallback(() => {
    loadA2p({ client_id: clientId }).then(
      (result) => (result.ok ? setView(result.data) : setLoadError(result.error)),
      () => setLoadError("Could not reach the server. Check your connection and try again."),
    );
  }, [clientId]);
  useEffect(reload, [reload]);

  if (loadError) return <FormError id={errorId} message={loadError} />;
  if (!view) return <p className="meta" role="status">Reading the texting registration…</p>;
  // F2-O (EN964): a shared registered service's registration was filed with its other app: its status only, as Twilio reads it
  if (view.shared)
    return (
      <section aria-labelledby={`${errorId}-title`} className="flex flex-col gap-2 border-t pt-4">
        <h3 id={`${errorId}-title`} className="text-base font-semibold">Business texting registration (A2P 10DLC)</h3>
        <p className="text-sm">{view.statusWords}</p>
        <p className="meta">Read every day from the campaign of the shared Messaging Service in your Twilio account. It is changed where it was filed.</p>
      </section>
    );
  const editing = !view.feesAccepted || fixing;
  return (
    <section aria-labelledby={`${errorId}-title`} className="flex flex-col gap-4 border-t pt-4">
      <h3 id={`${errorId}-title`} className="text-base font-semibold">Business texting registration (A2P 10DLC)</h3>
      <p className="text-sm">{view.statusWords}</p>
      {view.note && <p className="text-sm">{view.note}</p>}
      {view.resubmitNote && <p className="text-sm">{view.resubmitNote}</p>}
      <p className="meta">{view.timeline}</p>
      {(view.rejection.length > 0 || view.reopen.length > 0) && !fixing && <Rejection view={view} onFix={() => setFixing(true)} />}
      {editing && (
        <A2pForm
          clientId={clientId}
          view={view}
          reopen={fixing ? view.reopen : null}
          onDone={() => {
            setFixing(false);
            reload();
          }}
        />
      )}
      {!editing && <Steps clientId={clientId} view={view} onChange={reload} />}
      {view.offService.length > 0 && <OffService clientId={clientId} numbers={view.offService} onChange={reload} />}
    </section>
  );
}

function Rejection({ view, onFix }: { view: A2pView; onFix(): void }) {
  return (
    <div className="flex flex-col gap-2">
      <ul aria-label="Why it was rejected" className="flex flex-col gap-2">
        {view.rejection.map((r) => (
          <li key={r.code} className="text-sm">
            <span className="font-medium">Code {r.code}: {r.meaning}</span> {r.fix}{" "}
            <a href={r.link} target="_blank" rel="noopener noreferrer" className="underline">Twilio&apos;s page for code {r.code}</a>
          </li>
        ))}
      </ul>
      {view.rejection.length === 0 && <p className="text-sm">Twilio rejected it. The reason is in your Twilio Console.</p>}
      {view.reopen.length > 0 ? (
        <div>
          <Button type="button" variant="outline" onClick={onFix}>Fix and resubmit</Button>
        </div>
      ) : (
        <p className="text-sm">This registration cannot be resubmitted as it is: carriers do not accept it again.</p>
      )}
    </div>
  );
}

function ProblemList({ problems }: { problems: A2pProblem[] }) {
  if (problems.length === 0) return null;
  return (
    <ul aria-label="What to fix before filing" className="flex list-disc flex-col gap-1 pl-5 text-sm">
      {problems.map((p, i) => (
        <li key={`${p.rule}-${p.code}-${i}`}>
          {p.warning ? "Check: " : ""}
          {p.words}
          {p.code ? ` (carrier code ${p.code})` : ""}
        </li>
      ))}
    </ul>
  );
}

function A2pForm({ clientId, view, reopen, onDone }: { clientId: number; view: A2pView; reopen: A2pField[] | null; onDone(): void }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [form, setForm] = useState<A2pDraft>(view.form);
  const [problems, setProblems] = useState<A2pProblem[] | null>(null);
  const [ticked, setTicked] = useState(false);
  const [status, setStatus] = useState("");
  const errorId = useId();
  const set = (field: A2pField, value: unknown) => setForm((f) => ({ ...f, [field]: value === "" ? undefined : value }));
  const locked = (field: A2pField) => reopen !== null && !reopen.includes(field);
  const sole = form.brand_type === "sole_proprietor";
  const ein = form.has_ein === "yes";
  const blocking = (problems ?? []).some((p) => !p.warning);
  // the fees follow the registration type as it is chosen, so they are on the screen before the Submit
  const fees = form.brand_type ? { line: feeLine(form.brand_type), notes: feeNotes(form.brand_type) } : null;

  // blank sample boxes are kept on the screen, never saved
  const saveForm = () => saveA2pForm({ client_id: clientId, form: { ...form, samples: (form.samples ?? []).filter((x) => x.trim() !== "") } });
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    const saved = await submit(saveForm);
    if (!saved) return;
    setProblems(saved.problems);
    setStatus(saved.problems.some((p) => !p.warning) ? `Saved. ${saved.problems.filter((p) => !p.warning).length} thing(s) to fix before filing.` : "Saved. Nothing blocks the filing.");
  }
  // what is on the screen is saved and checked first, so the Submit files exactly what the owner sees
  async function file() {
    setStatus("");
    const saved = await submit(saveForm);
    if (!saved) return;
    setProblems(saved.problems);
    if (saved.problems.some((p) => !p.warning)) return setStatus("Not filed yet: fix what the list names first.");
    const done = await submit(() => submitA2p({ client_id: clientId, fees_accepted: ticked }));
    if (!done) return;
    setProblems(done.problems);
    if (!done.submitted) return setStatus("Not filed yet: fix what the list names first.");
    setStatus(reopen ? "Resubmitted: do the step below in your Twilio Console again." : "Ready: do each step below in your Twilio Console.");
    router.refresh();
    onDone();
  }

  const text = (field: A2pField, extra: { type?: string; inputMode?: "numeric" | "email" | "tel" | "url" } = {}) => (
    <TextField
      key={field}
      label={A2P_LABELS[field]}
      id={`a2p_${field}`}
      value={String(form[field] ?? "")}
      onChange={(e) => set(field, e.target.value)}
      disabled={locked(field)}
      hint={EXAMPLES[field]}
      autoComplete="off"
      error={fieldErrors[`form.${field}`]}
      {...extra}
    />
  );
  const area = (field: A2pField) => (
    <TextAreaField key={field} label={A2P_LABELS[field]} id={`a2p_${field}`} value={String(form[field] ?? "")} onChange={(e) => set(field, e.target.value)} disabled={locked(field)} hint={EXAMPLES[field]} error={fieldErrors[`form.${field}`]} />
  );
  const yesNo = (field: "has_ein" | "direct_lending") => (
    <fieldset className="flex flex-col gap-1.5" disabled={locked(field)}>
      <legend className="text-sm font-medium">{A2P_LABELS[field]}</legend>
      <div className="flex gap-4">
        {(["yes", "no"] as const).map((v) => (
          <label key={v} className="flex min-h-6 items-center gap-2 text-sm">
            <input type="radio" name={`a2p_${field}`} value={v} checked={form[field] === v} onChange={() => set(field, v)} className="size-4" />
            {v === "yes" ? "Yes" : "No"}
          </label>
        ))}
      </div>
    </fieldset>
  );
  const box = (field: "has_embedded_links" | "has_embedded_phone") => (
    <label className="flex min-h-6 items-center gap-2 text-sm">
      <input type="checkbox" id={`a2p_${field}`} checked={form[field] === true} onChange={(e) => set(field, e.target.checked)} disabled={locked(field)} className="size-4" />
      {A2P_LABELS[field]}
    </label>
  );
  const samples = [...(form.samples ?? [])];
  while (samples.length < 5) samples.push("");

  return (
    <form ref={formRef} method="post" onSubmit={save} noValidate className="flex flex-col gap-4" aria-label="Texting registration">
      {view.prefilled && <p className="text-sm">We filled in what we already know. Check every field before you file.</p>}
      {yesNo("has_ein")}
      {form.has_ein === "no" && <p className="text-sm">Without an EIN: one number and about 3,000 texts a day</p>}
      <SelectField label={A2P_LABELS.brand_type} id="a2p_brand_type" value={form.brand_type ?? ""} onChange={(e) => set("brand_type", e.target.value)} disabled={locked("brand_type")}>
        <option value="">Choose…</option>
        {BRAND_TYPES.filter((t) => form.has_ein !== "yes" || t !== "sole_proprietor").map((t) => (
          <option key={t} value={t}>{BRAND_TYPE_WORDS[t]}</option>
        ))}
      </SelectField>

      <fieldset className="flex flex-col gap-3">
        <legend className="text-sm font-semibold">The business</legend>
        {text("legal_name")}
        {ein && text("ein")}
        {ein && text("ein_issued_on", { type: "date" })}
        {ein && (
          <SelectField label={A2P_LABELS.business_type} id="a2p_business_type" value={form.business_type ?? ""} onChange={(e) => set("business_type", e.target.value)} disabled={locked("business_type")}>
            <option value="">Choose…</option>
            {BUSINESS_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </SelectField>
        )}
        {ein && (
          <SelectField label={A2P_LABELS.company_type} id="a2p_company_type" value={form.company_type ?? ""} onChange={(e) => set("company_type", e.target.value)} disabled={locked("company_type")}>
            <option value="">Choose…</option>
            {COMPANY_TYPES.map((t) => <option key={t} value={t}>{COMPANY_TYPE_WORDS[t]}</option>)}
          </SelectField>
        )}
        {ein && form.company_type === "public" && [text("stock_ticker"), text("stock_exchange"), text("brand_contact_email", { inputMode: "email" })]}
        {text("industry")}
        {text("website", { inputMode: "url" })}
        {text("privacy_url", { inputMode: "url" })}
        {text("terms_url", { inputMode: "url" })}
        {text("street")}
        {text("city")}
        {text("region")}
        {text("postal_code")}
        <SelectField label={A2P_LABELS.country} id="a2p_country" value={form.country ?? ""} onChange={(e) => set("country", e.target.value)} disabled={locked("country")}>
          <option value="">Choose…</option>
          <option value="US">United States</option>
          <option value="CA">Canada</option>
        </SelectField>
      </fieldset>

      <fieldset className="flex flex-col gap-3">
        <legend className="text-sm font-semibold">The authorized representative</legend>
        {text("rep_first_name")}
        {text("rep_last_name")}
        {text("rep_title")}
        {text("rep_email", { inputMode: "email" })}
        {text("rep_phone", { inputMode: "tel" })}
        {sole && text("mobile", { inputMode: "tel" })}
      </fieldset>

      <fieldset className="flex flex-col gap-3">
        <legend className="text-sm font-semibold">The texts</legend>
        {form.brand_type === "standard" && (
          <SelectField label={A2P_LABELS.use_case} id="a2p_use_case" value={form.use_case ?? ""} onChange={(e) => set("use_case", e.target.value)} disabled={locked("use_case")}>
            <option value="">Choose…</option>
            {USE_CASES.map((u) => <option key={u} value={u}>{USE_CASE_WORDS[u]}</option>)}
          </SelectField>
        )}
        {TEXT_AREAS.slice(0, 2).map(area)}
        {samples.map((sample, i) => (
          <TextAreaField
            key={`sample-${i}`}
            label={`Sample message ${i + 1}${i < 2 ? "" : " (optional)"}`}
            id={`a2p_sample_${i + 1}`}
            value={sample}
            disabled={locked("samples")}
            hint={i === 0 ? SAMPLE_HINT : undefined}
            onChange={(e) => {
              const next = [...samples];
              next[i] = e.target.value;
              set("samples", next);
            }}
          />
        ))}
        {TEXT_AREAS.slice(2).map(area)}
        {box("has_embedded_links")}
        {box("has_embedded_phone")}
        {yesNo("direct_lending")}
        <fieldset className="flex flex-col gap-1.5" disabled={locked("restricted")}>
          <legend className="text-sm font-medium">{A2P_LABELS.restricted}</legend>
          <p className="meta">Carriers never accept these, so a business that texts about them cannot register, and a rejection still costs the fee.</p>
          {(Object.keys(RESTRICTED) as Restricted[]).map((key) => (
            <label key={key} className="flex min-h-6 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={(form.restricted ?? []).includes(key)}
                onChange={(e) => set("restricted", e.target.checked ? [...(form.restricted ?? []), key] : (form.restricted ?? []).filter((k) => k !== key))}
                className="size-4"
              />
              {RESTRICTED[key].words}
            </label>
          ))}
        </fieldset>
      </fieldset>

      <div>
        <Button type="submit" variant="outline" disabled={busy}>Save and check</Button>
      </div>
      {problems && <ProblemList problems={problems} />}

      {!reopen && fees && (
        <div className="flex flex-col gap-2 rounded-md border p-3">
          <p className="text-sm font-semibold">Twilio&apos;s fees for this registration</p>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={ticked} onChange={(e) => setTicked(e.target.checked)} className="mt-0.5 size-4 shrink-0" />
            <span>{fees.line}</span>
          </label>
          {fees.notes.map((note) => <p key={note} className="meta">{note}</p>)}
        </div>
      )}
      {!reopen && !fees && <p className="meta">Choose the registration type to see Twilio&apos;s fees.</p>}
      <div>
        <Button type="button" disabled={busy || (!reopen && !ticked) || blocking} onClick={file} aria-describedby={error ? errorId : undefined}>
          {reopen ? "Resubmit" : "Submit"}
        </Button>
      </div>
      <FormError id={errorId} message={error} />
      <p role="status" className="min-h-5 text-sm">{status}</p>
    </form>
  );
}

function Steps({ clientId, view, onChange }: { clientId: number; view: A2pView; onChange(): void }) {
  return (
    <ol aria-label="Steps in your Twilio Console" className="flex flex-col gap-4">
      {view.steps.map((s, i) => (
        <li key={s.step} className="flex flex-col gap-2">
          <p className="text-sm font-semibold">
            Step {i + 1}: {STEP_WORDS[s.step].name}
            {s.done ? (s.done.read ? ": done, Twilio confirmed it" : ": done, entered by you") : ""}
          </p>
          {s.waiting && <p className="text-sm">{s.waiting}</p>}
          {s.open && <OpenStep clientId={clientId} state={s} onChange={onChange} />}
          {s.byHand && (s.step === "brand" || s.step === "campaign") && <ByHand clientId={clientId} step={s.step} onChange={onChange} />}
        </li>
      ))}
    </ol>
  );
}

function OpenStep({ clientId, state, onChange }: { clientId: number; state: A2pView["steps"][number]; onChange(): void }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [copied, setCopied] = useState("");
  const errorId = useId();
  const sidId = `a2p_sid_${state.step}`;
  async function copy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(`Copied: ${label}.`);
    } catch {
      setCopied("Copy did not work here: select the value and copy it.");
    }
  }
  async function done(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const sid = String(new FormData(event.currentTarget).get(sidId) ?? "");
    if (!(await submit(() => markA2pStepDone({ client_id: clientId, step: state.step, sid })))) return;
    router.refresh();
    onChange();
  }
  return (
    <form ref={formRef} method="post" onSubmit={done} noValidate className="flex flex-col gap-2" aria-label={state.guide.title}>
      <p className="text-sm font-medium">{state.guide.title}</p>
      <a href={state.guide.link} target="_blank" rel="noopener noreferrer" className="text-sm underline">Open this page in your Twilio Console</a>
      <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
        {state.guide.does.map((line) => <li key={line}>{line}</li>)}
      </ul>
      <dl className="flex flex-col gap-2">
        {state.guide.values.map((v) => (
          <div key={v.label} className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-start sm:gap-2">
            <dt className="text-sm font-medium sm:w-48 sm:shrink-0">{v.label}</dt>
            <dd className="min-w-0 flex-1 text-sm break-words whitespace-pre-wrap">{v.value}</dd>
            <dd>
              <Button type="button" variant="outline" size="sm" onClick={() => copy(v.label, v.value)} aria-label={`Copy ${v.label}`}>Copy</Button>
            </dd>
          </div>
        ))}
      </dl>
      <p role="status" className="min-h-5 text-sm">{copied}</p>
      <TextField label={state.sidLabel} id={sidId} autoComplete="off" spellCheck={false} error={fieldErrors.sid} />
      <div>
        <Button type="submit" disabled={busy} aria-describedby={error ? errorId : undefined}>I did this</Button>
      </div>
      <FormError id={errorId} message={error} />
    </form>
  );
}

function ByHand({ clientId, step, onChange }: { clientId: number; step: "brand" | "campaign"; onChange(): void }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [choice, setChoice] = useState<"in_review" | "approved" | "rejected">("in_review");
  const errorId = useId();
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const raw = String(new FormData(event.currentTarget).get(`a2p_codes_${step}`) ?? "");
    const codes = raw.split(/[\s,]+/).filter(Boolean);
    if (!(await submit(() => setA2pStatusByHand({ client_id: clientId, step, status: choice, ...(choice === "rejected" && { codes }) })))) return;
    router.refresh();
    onChange();
  }
  return (
    <form ref={formRef} method="post" onSubmit={save} noValidate className="flex flex-col gap-2" aria-label={`What Twilio shows for ${STEP_WORDS[step].name}`}>
      <p className="meta">Twilio&apos;s API does not show this record, so tell us what your Twilio Console shows.</p>
      <SelectField label="Twilio shows" id={`a2p_by_hand_${step}`} value={choice} onChange={(e) => setChoice(e.target.value as typeof choice)}>
        <option value="in_review">In review</option>
        <option value="approved">Approved</option>
        <option value="rejected">Rejected</option>
      </SelectField>
      {choice === "rejected" && <TextField label="Codes Twilio shows (optional)" id={`a2p_codes_${step}`} hint="For example 30909, 30924" error={fieldErrors["codes.0"]} />}
      <div>
        <Button type="submit" variant="outline" disabled={busy} aria-describedby={error ? errorId : undefined}>Save what Twilio shows</Button>
      </div>
      <FormError id={errorId} message={error} />
    </form>
  );
}

function OffService({ clientId, numbers, onChange }: { clientId: number; numbers: A2pView["offService"]; onChange(): void }) {
  const { formRef, busy, error, submit } = useSubmit();
  const errorId = useId();
  async function add(ref: string) {
    if (await submit(() => attachTwilioNumbers({ client_id: clientId, provider_refs: [ref] }))) onChange();
  }
  return (
    <form ref={formRef} method="post" onSubmit={(e) => e.preventDefault()} className="flex flex-col gap-2" aria-label="Numbers not texting">
      <p className="text-sm">These numbers are not on your Messaging Service, so they do not send texts:</p>
      <ul className="flex flex-col gap-2">
        {numbers.map((n) => (
          <li key={n.provider_ref} className="flex items-center gap-2 text-sm">
            {n.e164}
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => add(n.provider_ref)} aria-label={`Add ${n.e164} to texting`}>Add to texting</Button>
          </li>
        ))}
      </ul>
      <FormError id={errorId} message={error} />
    </form>
  );
}
