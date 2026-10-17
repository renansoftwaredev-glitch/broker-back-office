"use client";

import { useRouter } from "next/navigation";
import { ChevronRight, Plus } from "lucide-react";
import { type FormEvent, Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { Collapsible } from "@/components/collapsible";
import { PageHeader } from "@/components/page-header";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { removeRegistration, saveIncident, saveIncidentNotices, saveRegistration, seedStateRules } from "@/lib/actions/rules";
import { dayWords, formatMoney } from "@/lib/format";
import { dollarsText } from "@/lib/money";
import { consumersText } from "@/lib/funding/incidents";
import {
  REGISTRATION_KIND_LABELS, REGISTRATION_KINDS, REGISTRATION_STATUS_LABELS, REGISTRATION_STATUSES, type RegistrationKind, type RegistrationStatus, STATE_RULES,
  STATES, stateName,
} from "@/lib/funding/rules";

// The forms of the State rules page, a client's Registrations tab and the Incidents page (Funding Task 17). Each says its result in a
// status line; a failure shows under the form, or under the field it names.

const box = "size-4 shrink-0 accent-primary";

// Loads the research's state rules into the agency (owners and admins).
export function LoadStateRules() {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [status, setStatus] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    const result = await submit(seedStateRules);
    if (!result) return;
    setStatus(`${result.added} added; ${STATE_RULES.length - result.added} already loaded, left as they are.`);
    router.refresh();
  }

  return (
    <form method="post" onSubmit={onSubmit} className="flex flex-col gap-2">
      <div>
        <Button type="submit" disabled={busy}>
          Load the rules from the research
        </Button>
      </div>
      <FormError id="load-rules-error" message={error} />
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
    </form>
  );
}

// ---------------------------------------------------------------- the State rules table (Task 98-4d)

/** One state rule as the page shows it: every value is the rule's own words, worked out on the server (capText, dayWords, stateName). */
export type StateRuleRow = {
  id: number;
  state: string;
  law: string;
  brokers: string;
  covered: string;
  verified: string;
  facts: [label: string, value: string][];
  source: { url: string; host: string };
};

// One row per rule (state, law, whether brokers register, the offers it covers, when it was last verified); the state's name opens the
// rest of the rule in a row under it, as a region named by the state. The words and data are the rules' own (Task 98-4d: unchanged).
export function StateRulesTable({ rules }: { rules: StateRuleRow[] }) {
  const [open, setOpen] = useState<Set<number>>(new Set());
  const toggle = (id: number) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return (
    <div className="card relative overflow-x-auto max-md:overflow-x-visible">
      <table role="table" className="data-table data-list">
        <caption className="sr-only">State rules</caption>
        <thead role="rowgroup">
          <tr role="row">
            {["State", "Law", "Brokers register", "Offers covered", "Last verified"].map((heading) => (
              <th key={heading} scope="col" role="columnheader">{heading}</th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rules.map((rule) => {
            const shown = open.has(rule.id);
            const panel = `rule-${rule.id}-details`;
            return (
              <Fragment key={rule.id}>
                <tr role="row">
                  <th scope="row" role="rowheader" data-phone="title" className="whitespace-nowrap">
                    <button
                      type="button"
                      aria-expanded={shown}
                      aria-controls={panel}
                      onClick={() => toggle(rule.id)}
                      // row-link: the button's box stretches over the row, so a press anywhere on it opens the rule (globals.css)
                      className="row-link -ml-1 inline-flex items-center gap-1 rounded-sm px-1"
                    >
                      <ChevronRight aria-hidden="true" className={`size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none${shown ? " rotate-90" : ""}`} />
                      {rule.state}
                    </button>
                  </th>
                  <td role="cell" data-phone="below" className="min-w-64 [overflow-wrap:anywhere]">{rule.law}</td>
                  <td role="cell" data-phone="meta" className="whitespace-nowrap max-md:font-normal">
                    <span className="md:hidden">Brokers register: </span>
                    {rule.brokers}
                  </td>
                  <td role="cell" data-phone="meta" className="whitespace-nowrap max-md:font-normal">{rule.covered}</td>
                  <td role="cell" data-phone="aside" className="whitespace-nowrap text-muted-foreground">{rule.verified}</td>
                </tr>
                <tr role="row" id={panel} hidden={!shown} className={shown ? "hover:bg-transparent" : "hidden"}>
                  <td role="cell" colSpan={5} data-phone="below" className="bg-surface-2">
                    <section aria-label={rule.state} className="flex max-w-4xl flex-col gap-3 py-2">
                      <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[150px_minmax(0,1fr)]">
                        {rule.facts.map(([label, value]) => (
                          <div key={label} className="contents">
                            <dt className="text-muted-foreground">{label}</dt>
                            <dd className="min-w-0 [overflow-wrap:anywhere]">{value}</dd>
                          </div>
                        ))}
                      </dl>
                      <p className="meta">
                        Source:{" "}
                        <a href={rule.source.url} className="underline underline-offset-2">
                          {rule.source.host}
                        </a>
                        {` · Last verified ${rule.verified}`}
                      </p>
                    </section>
                  </td>
                </tr>
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------- registrations (records only, FR36)

export type RegistrationRow = {
  id: number;
  state: string;
  kind: RegistrationKind;
  number: string | null;
  status: RegistrationStatus;
  renews_on: string | null;
  bond_cents: number | null;
  bond_expires_on: string | null;
  marked: string | null; // "Oct 16, 2026, by owner@example.com": when a state deadline's "Mark as done" wrote it, and who (C25)
};


// Records a registration, or saves one (`registration`). Owners and admins.
function RegistrationForm({ clientId, registration: r }: { clientId: number; registration: RegistrationRow | null }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const p = r ? `reg-${r.id}-` : "reg-new-";
  const field = (name: string) => ({ id: `${p}${name}`, error: fieldErrors[name] ?? null });

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(`${p}${name}`) ?? "");
    setStatus("");
    const state = text("state");
    const saved = await submit(() =>
      saveRegistration({
        client_id: clientId,
        ...(r ? { id: r.id } : {}),
        state,
        kind: text("kind") as RegistrationKind,
        number: text("number"),
        status: text("status") as RegistrationStatus,
        renews_on: text("renews_on"),
        bond: text("bond"),
        bond_expires_on: text("bond_expires_on"),
      }),
    );
    if (!saved) return;
    if (!r) form.reset();
    setStatus(`${r ? "Saved" : "Added"} the ${stateName(state)} registration.`);
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField label="State" {...field("state")} defaultValue={r?.state ?? ""}>
          <option value="" disabled>
            Choose a state
          </option>
          {Object.entries(STATES).map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </SelectField>
        <SelectField label="Kind" {...field("kind")} defaultValue={r?.kind ?? REGISTRATION_KINDS[0]}>
          {REGISTRATION_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {REGISTRATION_KIND_LABELS[kind]}
            </option>
          ))}
        </SelectField>
        <TextField label="Registration number" {...field("number")} defaultValue={r?.number ?? ""} maxLength={100} hint="The NMLS or state number" autoComplete="off" />
        <SelectField label="Status" {...field("status")} defaultValue={r?.status ?? "active"}>
          {REGISTRATION_STATUSES.map((s) => (
            <option key={s} value={s}>
              {REGISTRATION_STATUS_LABELS[s]}
            </option>
          ))}
        </SelectField>
        <TextField label="Renews on" type="date" {...field("renews_on")} defaultValue={r?.renews_on ?? ""} />
        <TextField label="Bond amount" inputMode="decimal" {...field("bond")} defaultValue={dollarsText(r?.bond_cents ?? null)} hint="In dollars; leave blank if none" />
        <TextField label="Bond expires on" type="date" {...field("bond_expires_on")} defaultValue={r?.bond_expires_on ?? ""} />
      </div>
      <FormError id={`${p}error`} message={error} />
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
      <div>
        <Button type="submit" disabled={busy}>
          {r ? "Save registration" : "Add registration"}
        </Button>
      </div>
    </form>
  );
}

// A date column ("2027-01-31") as "Jan 31, 2027": a calendar day, so read in UTC.
const day = (iso: string | null) => (iso ? dayWords(iso) : "Not recorded");

// The client's registrations, each with its facts; owners and admins (`admin`) edit and remove them and add new ones. A removed record
// leaves the page, so the panel says the result.
export function RegistrationsPanel({ clientId, registrations, admin }: { clientId: number; registrations: RegistrationRow[]; admin: boolean }) {
  const [status, setStatus] = useState("");
  return (
    <div className="flex flex-col gap-6">
      {registrations.length === 0 ? (
        <p className="meta">No registrations recorded yet.</p>
      ) : (
        registrations.map((r) => {
          const name = `${stateName(r.state)}: ${REGISTRATION_KIND_LABELS[r.kind] ?? r.kind}`;
          const facts: [string, string][] = [
            ["Number", r.number ?? "Not recorded"],
            ["Status", REGISTRATION_STATUS_LABELS[r.status] ?? r.status],
            ["Renews on", day(r.renews_on)],
            ["Bond", r.bond_cents === null ? "None recorded" : formatMoney(r.bond_cents)],
            ["Bond expires on", day(r.bond_expires_on)],
            ...(r.marked ? [["Deadline marked done", r.marked] as [string, string]] : []),
          ];
          return (
            <section key={r.id} aria-labelledby={`registration-${r.id}`} className="card flex max-w-3xl flex-col gap-3 p-5">
              <h2 id={`registration-${r.id}`} className="section-title">
                {name}
              </h2>
              <dl className="grid grid-cols-[130px_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
                {facts.map(([label, value]) => (
                  <div key={label} className="contents">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="min-w-0 [overflow-wrap:anywhere]">{value}</dd>
                  </div>
                ))}
              </dl>
              {admin && (
                <>
                  <Collapsible flat title={`Edit ${name}`}>
                    <RegistrationForm clientId={clientId} registration={r} />
                  </Collapsible>
                  <RemoveRegistration clientId={clientId} id={r.id} name={name} onRemoved={() => setStatus(`Removed ${name}.`)} />
                </>
              )}
            </section>
          );
        })
      )}
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
      {admin && (
        <div className="max-w-3xl">
          <Collapsible title="Add a registration">
            <RegistrationForm clientId={clientId} registration={null} />
          </Collapsible>
        </div>
      )}
    </div>
  );
}

// Removes a registration after a confirm step.
function RemoveRegistration({ clientId, id, name, onRemoved }: { clientId: number; id: number; name: string; onRemoved: () => void }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!(await submit(() => removeRegistration({ client_id: clientId, id })))) return;
    onRemoved();
    router.refresh();
  }

  return (
    <Collapsible flat title={`Remove ${name}`}>
      <form method="post" onSubmit={onSubmit} className="flex flex-col gap-2">
        <p className="text-sm">This deletes the record of this registration.</p>
        <div>
          <Button type="submit" variant="outline" disabled={busy}>
            Remove registration
          </Button>
        </div>
        <FormError id={`reg-${id}-remove-error`} message={error} />
      </form>
    </Collapsible>
  );
}

// ---------------------------------------------------------------- the incident register (owners only)

export type IncidentRow = { id: number; discovered_on: string; summary: string; consumers_by_state: Record<string, number>; texas_registrant: boolean };

// Records an incident, or saves one (`incident`). A new incident starts with no date: the day of discovery is required, and none is guessed.
// The Incidents page's header with its one primary action (Task 98-1 fix I-4): "Record an incident" opens the form under the header and
// moves focus to its first field; pressed again it closes it. One control, with no reliance on a browser opening a closed <details>.
export function RecordIncident({ title, intro, meta, children }: { title: string; intro: string; meta: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) box.current?.querySelector<HTMLElement>("input, textarea, select")?.focus();
  }, [open]);
  return (
    <>
      <PageHeader
        title={title}
        intro={intro}
        meta={meta}
        actions={
          <Button type="button" aria-expanded={open} aria-controls="record-incident" onClick={() => setOpen(!open)}>
            <Plus aria-hidden="true" />
            Record an incident
          </Button>
        }
      />
      {/* the hidden attribute on a box with no display class of its own, so the card's styles cannot override it */}
      <div ref={box} id="record-incident" hidden={!open}>
        <div className="card max-w-3xl p-4">{children}</div>
      </div>
    </>
  );
}

export function IncidentForm({ incident: i }: { incident: IncidentRow | null }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const p = i ? `inc-${i.id}-` : "inc-new-";
  const field = (name: string) => ({ id: `${p}${name}`, error: fieldErrors[name] ?? null });

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(`${p}${name}`) ?? "");
    setStatus("");
    const saved = await submit(() =>
      saveIncident({
        ...(i ? { id: i.id } : {}),
        discovered_on: text("discovered_on"),
        summary: text("summary"),
        consumers: text("consumers"),
        texas_registrant: data.get(`${p}texas_registrant`) === "on",
      }),
    );
    if (!saved) return;
    if (!i) form.reset();
    setStatus(i ? "Saved the incident." : "Recorded the incident.");
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <TextField label="Discovered on" type="date" {...field("discovered_on")} defaultValue={i?.discovered_on ?? ""} required />
      <TextAreaField
        label="What happened"
        {...field("summary")}
        defaultValue={i?.summary ?? ""}
        maxLength={2000}
        hint="In plain words, with no consumer names, numbers or account details"
      />
      <TextField
        label="Consumers affected, by state"
        {...field("consumers")}
        defaultValue={i ? consumersText(i.consumers_by_state) : ""}
        autoComplete="off"
        hint="Each state's two-letter code and a count, separated by commas, like TX 300, FL 12"
      />
      <label className="inline-flex min-h-8 items-center gap-2 text-sm">
        <input type="checkbox" name={`${p}texas_registrant`} defaultChecked={i?.texas_registrant ?? false} className={box} />
        Registered with the Texas OCCC as a sales-based financing registrant
      </label>
      <FormError id={`${p}error`} message={error} />
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
      <div>
        <Button type="submit" disabled={busy}>
          {i ? "Save incident" : "Record incident"}
        </Button>
      </div>
    </form>
  );
}

// The day each due notice was sent; blank: not sent.
export function NoticesForm({ id, due }: { id: number; due: { recipient: string; sent_on: string }[] }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setStatus("");
    const sent = Object.fromEntries(due.map((d, n) => [d.recipient, String(data.get(`notice-${id}-${n}`) ?? "")]));
    if (!(await submit(() => saveIncidentNotices({ id, sent })))) return;
    setStatus("Saved the notices.");
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {due.map((d, n) => (
          <TextField
            key={d.recipient}
            label={`${d.recipient} notice sent on`}
            type="date"
            id={`notice-${id}-${n}`}
            defaultValue={d.sent_on}
            error={fieldErrors[`sent.${d.recipient}`] ?? null}
          />
        ))}
      </div>
      <FormError id={`notice-${id}-error`} message={error} />
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
      <div>
        <Button type="submit" disabled={busy}>
          Save notices
        </Button>
      </div>
    </form>
  );
}
