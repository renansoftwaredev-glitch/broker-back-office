"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Collapsible } from "@/components/collapsible";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import type { ActionResult } from "@/lib/actions/result";
import { recordTradelineReport, removeTradeline, removeTradelineReport, saveTradeline } from "@/lib/actions/tradelines";
import { formatMoney } from "@/lib/format";
import {
  BUREAU_LABELS, BUREAUS, type Bureau, EXPECTED_NOTE, expectedBy, TRADELINE_TYPE_LABELS, TRADELINE_TYPES, TRADELINE_WORDS as W, type TradelineType,
} from "@/lib/funding/tradelines";

export type TradelineRow = {
  id: number;
  vendor: string;
  type: TradelineType;
  applied_on: string | null;
  approved_on: string | null;
  limit_cents: number | null;
  terms: string | null;
  fee_cents: number | null;
  renewal_on: string | null;
  due_on: string | null;
  paid_on: string | null;
  claimed_bureaus: Bureau[];
  claim_source: string | null;
  // document: the file name of the report it was seen on; note: where it was seen, when no report is saved (FR34)
  reports: { id: number; bureau: Bureau; seen_on: string; document: string | null; note: string | null }[];
};
type CreditReport = { id: number; file_name: string };

const dayFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
// "2026-11-30" → "Nov 30, 2026"
const day = (date: string) => dayFormat.format(Date.parse(`${date}T00:00:00Z`));
const dollars = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2));
const box = "size-4 shrink-0 accent-primary";

// Tradelines on a business credit deal (Funding Task 14, spec §4.3). Each shows two lists that never merge: the bureaus the vendor says it
// reports to, and the bureaus it was seen on (verified on file, with the date and the report). Only the second counts. An approved
// tradeline shows when it is expected on the file: approval + 90 days, a vendor-reported estimate. Owners and admins (canRemove) remove a
// tradeline or a verified report, after a confirm step; the database records each removal (FR35).
export function TradelinesPanel({
  clientId,
  opportunityId,
  today,
  tradelines,
  creditReports,
  canRemove,
}: {
  clientId: number;
  opportunityId: number;
  today: string; // the client's local date: the default "date seen"
  tradelines: TradelineRow[];
  creditReports: CreditReport[]; // the deal's stored credit reports, to say which one a bureau was seen on
  canRemove: boolean;
}) {
  // a removed item leaves the page, so its result is said here
  const [status, setStatus] = useState("");
  return (
    <div className="flex flex-col gap-4">
      <p className="meta">{W.intro}</p>
      {tradelines.length === 0 ? (
        <p className="meta">{W.none}</p>
      ) : (
        tradelines.map((tradeline) => (
          <TradelineItem
            key={tradeline.id}
            clientId={clientId}
            opportunityId={opportunityId}
            today={today}
            tradeline={tradeline}
            creditReports={creditReports}
            canRemove={canRemove}
            onRemoved={setStatus}
          />
        ))
      )}
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
      <Collapsible flat title="Add a tradeline">
        <TradelineForm clientId={clientId} opportunityId={opportunityId} tradeline={null} />
      </Collapsible>
    </div>
  );
}

function TradelineItem({ clientId, opportunityId, today, tradeline: t, creditReports, canRemove, onRemoved }: {
  clientId: number;
  opportunityId: number;
  today: string;
  tradeline: TradelineRow;
  creditReports: CreditReport[];
  canRemove: boolean;
  onRemoved: (status: string) => void;
}) {
  const id = `tl-${t.id}`;
  const facts: [string, string | null][] = [
    ["Applied", t.applied_on && day(t.applied_on)],
    ["Approved", t.approved_on && day(t.approved_on)],
    ["Credit limit", t.limit_cents === null ? null : formatMoney(t.limit_cents)],
    ["Terms", t.terms],
    ["Fee", t.fee_cents === null ? null : formatMoney(t.fee_cents)],
    ["Renewal date", t.renewal_on && day(t.renewal_on)],
    ["Invoice due", t.due_on && day(t.due_on)],
    ["Paid", t.paid_on && day(t.paid_on)],
  ];
  const shown = facts.filter((fact): fact is [string, string] => !!fact[1]);
  const open = BUREAUS.filter((bureau) => !t.reports.some((r) => r.bureau === bureau));
  const reports = BUREAUS.flatMap((bureau) => t.reports.filter((r) => r.bureau === bureau));

  return (
    <article aria-labelledby={`${id}-name`} className="flex flex-col gap-3 rounded-md border p-4">
      <div className="flex flex-col gap-0.5">
        <h3 id={`${id}-name`} className="font-medium break-words">
          {t.vendor}
        </h3>
        <p className="meta">{TRADELINE_TYPE_LABELS[t.type]}</p>
      </div>
      {shown.length > 0 && (
        <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
          {shown.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="min-w-0 break-words">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {t.approved_on && (
        <p className="text-sm">
          {W.expected} {day(expectedBy(t.approved_on))} {EXPECTED_NOTE}
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1.5">
          <h4 id={`${id}-claimed`} className="text-sm font-medium">
            {W.claimed}
          </h4>
          <ul aria-labelledby={`${id}-claimed`} className="flex flex-col gap-1 text-sm">
            {t.claimed_bureaus.length === 0 ? (
              <li className="text-muted-foreground">{W.noClaim}</li>
            ) : (
              t.claimed_bureaus.map((bureau) => <li key={bureau}>{`${W.vendorSays}: ${BUREAU_LABELS[bureau]}`}</li>)
            )}
          </ul>
          {t.claim_source && <p className="meta break-words">{`${W.claimSource}: ${t.claim_source}`}</p>}
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <h4 id={`${id}-verified`} className="text-sm font-medium">
            {W.verified}
          </h4>
          <ul aria-labelledby={`${id}-verified`} className="flex flex-col gap-1 text-sm">
            {t.reports.length === 0 ? (
              <li className="text-muted-foreground">{W.notSeen}</li>
            ) : (
              reports.map((r) => (
                <li key={r.bureau} className="break-words">
                  {`${BUREAU_LABELS[r.bureau]}, seen ${day(r.seen_on)}${r.document ? `, on ${r.document}` : r.note ? `: ${r.note}` : ""}`}
                </li>
              ))
            )}
          </ul>
        </div>
      </div>

      {open.length > 0 && (
        <Collapsible flat title={`Record a verified report for ${t.vendor}`}>
          <ReportForm tradelineId={t.id} bureaus={open} today={today} creditReports={creditReports} />
        </Collapsible>
      )}
      <Collapsible flat title={`Edit ${t.vendor}`}>
        <TradelineForm clientId={clientId} opportunityId={opportunityId} tradeline={t} />
      </Collapsible>
      {canRemove && (
        <>
          {reports.map((r) => {
            const what = `the ${BUREAU_LABELS[r.bureau]} report for ${t.vendor}`;
            return (
              <RemoveControl
                key={r.id}
                id={`${id}-report-${r.id}-remove`}
                title={W.remove(what)}
                text={W.removeReport}
                run={() => removeTradelineReport({ client_id: clientId, id: r.id })}
                onRemoved={() => onRemoved(W.removed(what))}
              />
            );
          })}
          <RemoveControl
            id={`${id}-remove`}
            title={W.remove(t.vendor)}
            text={W.removeTradeline}
            run={() => removeTradeline({ client_id: clientId, id: t.id })}
            onRemoved={() => onRemoved(W.removed(t.vendor))}
          />
        </>
      )}
    </article>
  );
}

// ---------------------------------------------------------------- adding or editing a tradeline

function TradelineForm({ clientId, opportunityId, tradeline: t }: { clientId: number; opportunityId: number; tradeline: TradelineRow | null }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const p = t ? `tl-${t.id}-` : "tl-new-";
  const field = (name: string) => ({ id: `${p}${name}`, error: fieldErrors[name] ?? null });
  const claimError = Object.entries(fieldErrors).find(([key]) => key.startsWith("claimed_bureaus"))?.[1] ?? null;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(`${p}${name}`) ?? "");
    setStatus("");
    const vendor = text("vendor").trim();
    const saved = await submit(() =>
      saveTradeline({
        client_id: clientId,
        opportunity_id: opportunityId,
        ...(t ? { id: t.id } : {}),
        vendor,
        type: text("type") as TradelineType,
        applied_on: text("applied_on"),
        approved_on: text("approved_on"),
        limit: text("limit"),
        terms: text("terms"),
        fee: text("fee"),
        renewal_on: text("renewal_on"),
        due_on: text("due_on"),
        paid_on: text("paid_on"),
        claimed_bureaus: data.getAll(`${p}claimed`).map(String) as Bureau[],
        claim_source: text("claim_source"),
      }),
    );
    if (!saved) return;
    if (!t) form.reset();
    setStatus(t ? `Saved ${vendor}.` : `Added ${vendor}.`);
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <TextField label="Vendor" {...field("vendor")} defaultValue={t?.vendor ?? ""} maxLength={120} required />
      <SelectField label="Type" {...field("type")} defaultValue={t?.type ?? "net_terms"}>
        {TRADELINE_TYPES.map((type) => (
          <option key={type} value={type}>
            {TRADELINE_TYPE_LABELS[type]}
          </option>
        ))}
      </SelectField>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Applied on" type="date" {...field("applied_on")} defaultValue={t?.applied_on ?? ""} />
        <TextField label="Approved on" type="date" {...field("approved_on")} defaultValue={t?.approved_on ?? ""} hint={W.approvedHint} />
        <TextField label="Credit limit" inputMode="decimal" {...field("limit")} defaultValue={dollars(t?.limit_cents ?? null)} hint="In dollars, for example 5000" />
        <TextField label="Terms" {...field("terms")} defaultValue={t?.terms ?? ""} maxLength={200} hint="For example: Net 30" />
        <TextField label="Fee" inputMode="decimal" {...field("fee")} defaultValue={dollars(t?.fee_cents ?? null)} hint="In dollars; leave blank if none" />
        <TextField label="Renewal date" type="date" {...field("renewal_on")} defaultValue={t?.renewal_on ?? ""} />
        <TextField label="Invoice due" type="date" {...field("due_on")} defaultValue={t?.due_on ?? ""} />
        <TextField label="Paid on" type="date" {...field("paid_on")} defaultValue={t?.paid_on ?? ""} />
      </div>
      <fieldset className="flex flex-col gap-2" aria-describedby={claimError ? `${p}claimed-error` : `${p}claimed-hint`}>
        <legend className="text-sm font-medium">Bureaus the vendor says it reports to</legend>
        <p id={`${p}claimed-hint`} className="text-sm text-muted-foreground">
          {W.claimHint}
        </p>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {BUREAUS.map((bureau) => (
            <label key={bureau} className="inline-flex min-h-8 items-center gap-2 text-sm">
              <input type="checkbox" name={`${p}claimed`} value={bureau} defaultChecked={t?.claimed_bureaus.includes(bureau) ?? false} className={box} />
              {BUREAU_LABELS[bureau]}
            </label>
          ))}
        </div>
        <FormError id={`${p}claimed-error`} message={claimError} />
      </fieldset>
      <TextField label="Where the claim came from" {...field("claim_source")} defaultValue={t?.claim_source ?? ""} maxLength={200} hint="For example: the vendor's website" />
      <FormError id={`${p}error`} message={error} />
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
      <div>
        <Button type="submit" disabled={busy}>
          {t ? "Save tradeline" : "Add tradeline"}
        </Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- recording a bureau the tradeline was seen on

function ReportForm({ tradelineId, bureaus, today, creditReports }: { tradelineId: number; bureaus: Bureau[]; today: string; creditReports: CreditReport[] }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const p = `tl-${tradelineId}-report-`;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const document = String(data.get(`${p}document`) ?? "");
    const bureau = String(data.get(`${p}bureau`) ?? "") as Bureau;
    setStatus("");
    const saved = await submit(() =>
      recordTradelineReport({
        tradeline_id: tradelineId,
        bureau,
        seen_on: String(data.get(`${p}seen_on`) ?? ""),
        vault_document_id: document ? Number(document) : null,
        source_note: String(data.get(`${p}source_note`) ?? ""),
      }),
    );
    if (!saved) return;
    setStatus(`Recorded ${BUREAU_LABELS[bureau] ?? "the bureau"} as verified.`);
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField label="Bureau" id={`${p}bureau`} error={fieldErrors.bureau ?? null}>
          {bureaus.map((bureau) => (
            <option key={bureau} value={bureau}>
              {BUREAU_LABELS[bureau]}
            </option>
          ))}
        </SelectField>
        <TextField label="Date seen on the file" type="date" id={`${p}seen_on`} defaultValue={today} max={today} error={fieldErrors.seen_on ?? null} />
      </div>
      <SelectField
        label="Report it was seen on"
        id={`${p}document`}
        defaultValue=""
        error={fieldErrors.vault_document_id ?? null}
        hint={creditReports.length === 0 ? W.noDocument : undefined}
      >
        <option value="">No saved report</option>
        {creditReports.map((report) => (
          <option key={report.id} value={report.id}>
            {report.file_name}
          </option>
        ))}
      </SelectField>
      <TextField label={W.sourceLabel} id={`${p}source_note`} maxLength={200} hint={W.sourceHint} error={fieldErrors.source_note ?? null} />
      <FormError id={`${p}error`} message={error} />
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
      <div>
        <Button type="submit" disabled={busy}>
          {W.record}
        </Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- removing (FR35)

// A disclosure that says what removing means, then removes for good. The page refreshes without the item, so the panel says the result.
function RemoveControl({ id, title, text, run, onRemoved }: {
  id: string;
  title: string;
  text: string;
  run: () => Promise<ActionResult<{ id: number }>>;
  onRemoved: () => void;
}) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!(await submit(run))) return;
    onRemoved();
    router.refresh();
  }

  return (
    <Collapsible flat title={title}>
      <form method="post" onSubmit={onSubmit} className="flex flex-col gap-2">
        <p className="text-sm">{text}</p>
        <div>
          <Button type="submit" variant="outline" disabled={busy}>
            {W.removeButton}
          </Button>
        </div>
        <FormError id={`${id}-error`} message={error} />
      </form>
    </Collapsible>
  );
}
