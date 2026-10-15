"use client";

import { Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useRef, useState } from "react";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { useSubmit } from "@/components/use-submit";
import { removeInvoiceItem, saveCoupon, saveInvoiceItem, saveLateFeePolicy, saveTaxRates, setCouponActive } from "@/lib/actions/payments";
import type { ActionResult } from "@/lib/actions/result";
import { dayWords } from "@/lib/format";
import { dollarsText, formatMoney, toCents } from "@/lib/money";
import { type LateFeePolicy, lateFeeWords, percentWords, rateWords, type TaxRate } from "@/lib/payments/invoice-math";

// Settings → Payments, the invoice money cards (engine Task 34b), owners and admins: tax rates (chosen on each invoice), the late-fee
// policy (a late fee is its own draft invoice, made each hour it is due), coupons (on or off, uses in all and per customer, dates), and
// saved items picked into invoice lines. There is no surcharge setting anywhere (GHL-PARITY M23). Each card says what happened in its own
// status line; a row's button that disappears hands focus to that line (WCAG 2.4.3).

export type CouponSummary = {
  id: number;
  code: string;
  kind: "percent" | "fixed";
  value: number;
  active: boolean;
  max_redemptions: number | null;
  limit_per_contact: number | null;
  starts_on: string | null;
  ends_on: string | null;
  duration: "once" | "forever" | "months"; // Task 35: on a repeating invoice
  duration_months: number | null;
  used: number;
};
export type ItemSummary = { id: number; name: string; unit_cents: number; taxable: boolean };

function Saved({ text, focusRef }: { text: string; focusRef?: React.RefObject<HTMLParagraphElement | null> }) {
  return (
    <p ref={focusRef} role="status" tabIndex={-1} className="min-h-5 text-sm">
      {text}
    </p>
  );
}

// ---------------------------------------------------------------- tax rates

export function TaxRatesCard({ clientId, rates: initial }: { clientId: number; rates: TaxRate[] }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [saved, setSaved] = useState("");
  const status = useRef<HTMLParagraphElement>(null);
  // the list as last saved here, so a second change made before the page reloads builds on the first
  const [rates, setRates] = useState(initial);

  async function store(next: { label: string; rate: string }[], words: string, form?: HTMLFormElement) {
    setSaved("");
    if (!(await submit(() => saveTaxRates({ client_id: clientId, rates: next })))) return;
    setRates(next.map((r) => ({ label: r.label.trim(), rate_ppm: Math.round(Number(r.rate.replace("%", "")) * 10_000) })));
    form?.reset();
    setSaved(words);
    status.current?.focus();
    router.refresh();
  }
  const kept = rates.map((r) => ({ label: r.label, rate: String(r.rate_ppm / 10_000) }));
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const label = String(data.get("tax-label") ?? "").trim();
    void store([...kept, { label, rate: String(data.get("tax-rate") ?? "") }], `${label || "The rate"} added.`, event.currentTarget);
  }
  const rateError = Object.entries(fieldErrors).find(([key]) => key.startsWith("rates"))?.[1] ?? null;

  return (
    <section aria-labelledby="tax-rates" className="card flex min-w-0 flex-col gap-3 p-5">
      <h2 id="tax-rates" className="section-title">
        Tax rates
      </h2>
      <p className="meta">Choose them on each invoice. Each rate is worked out on the taxed lines after discounts and rounded to the cent.</p>
      {rates.length === 0 ? (
        <p className="text-sm">No tax rates yet.</p>
      ) : (
        <ul aria-label="Tax rates" className="flex flex-col divide-y rounded-md border">
          {rates.map((rate) => (
            <li key={rate.label} className="flex min-h-12 items-center gap-3 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 break-words">{rate.label}</span>
              <span className="tabular-nums">{rateWords(rate.rate_ppm)}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={busy}
                aria-label={`Remove ${rate.label}`}
                onClick={() => store(kept.filter((r) => r.label !== rate.label), `${rate.label} removed. Invoices already made keep it.`)}
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {rates.length < 10 && (
        <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] items-end gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]">
          <TextField label="Name" id="tax-label" autoComplete="off" maxLength={40} placeholder="State tax" />
          <TextField label="Rate (%)" id="tax-rate" inputMode="decimal" autoComplete="off" placeholder="8.875" />
          <Button type="submit" variant="outline" disabled={busy} className="col-span-2 w-fit sm:col-span-1">
            <Plus aria-hidden="true" />
            Add the rate
          </Button>
        </form>
      )}
      <FormError id="tax-rates-error" message={rateError ?? error} />
      <Saved text={saved} focusRef={status} />
    </section>
  );
}

// ---------------------------------------------------------------- late fees

export function LateFeeCard({ clientId, policy }: { clientId: number; policy: LateFeePolicy | null }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [kind, setKind] = useState<"off" | "flat" | "percent">(policy?.kind ?? "off");
  const [saved, setSaved] = useState("");
  const [preview, setPreview] = useState<LateFeePolicy | null>(policy);

  // the sentence follows what is typed, before it is saved
  function read(form: HTMLFormElement): LateFeePolicy | null {
    const data = new FormData(form);
    const text = (field: string) => String(data.get(field) ?? "").trim();
    const value = toCents(text("late-value").replace(/^\$/, "").replace(/%$/, "").replaceAll(",", ""));
    const grace = Number(text("late-grace") || "0");
    const every = text("late-every") ? Number(text("late-every")) : null;
    const cap = text("late-cap") ? toCents(text("late-cap").replace(/^\$/, "").replaceAll(",", "")) : null;
    if (kind === "off" || !value || !Number.isInteger(grace)) return null;
    return { ...(kind === "flat" ? { kind, cents: value } : { kind, bp: value }), grace_days: grace, every_days: every, max_count: every ? Number(text("late-max") || "1") : null, cap_cents: cap };
  }
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved("");
    const data = new FormData(event.currentTarget);
    const text = (field: string) => String(data.get(field) ?? "");
    const done = await submit(() =>
      saveLateFeePolicy({ client_id: clientId, kind, value: text("late-value"), grace_days: text("late-grace"), every_days: text("late-every"), max_count: text("late-max"), cap: text("late-cap") }),
    );
    if (!done) return;
    setSaved(kind === "off" ? "Late fees are off." : "Saved.");
    router.refresh();
  }
  const value = policy ? (policy.kind === "flat" ? dollarsText(policy.cents) : String(policy.bp / 100)) : "";

  return (
    <section aria-labelledby="late-fees" className="card flex min-w-0 flex-col gap-3 p-5">
      <h2 id="late-fees" className="section-title">
        Late fees
      </h2>
      <p className="meta">A late fee is its own small invoice, made as a draft for you to send. Owners and admins are told when one is ready.</p>
      <form ref={formRef} method="post" onSubmit={onSubmit} onChange={(e) => (setSaved(""), setPreview(read(e.currentTarget)))} noValidate className="flex flex-col gap-4">
        <fieldset className="flex flex-wrap gap-x-5 gap-y-1">
          <legend className="mb-1.5 text-sm font-medium">Late fee</legend>
          {(["off", "flat", "percent"] as const).map((k) => (
            <label key={k} className="flex min-h-6 items-center gap-2 text-sm">
              <input type="radio" name="late-kind" value={k} className="size-4" checked={kind === k} onChange={() => setKind(k)} />
              {k === "off" ? "No late fees" : k === "flat" ? "A flat amount" : "A percent of what is still due"}
            </label>
          ))}
        </fieldset>
        {kind !== "off" && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <TextField label={kind === "flat" ? "Amount ($)" : "Percent"} id="late-value" inputMode="decimal" autoComplete="off" defaultValue={value} placeholder={kind === "flat" ? "25.00" : "1.5"} error={fieldErrors.value} />
            <TextField label="Days of grace" id="late-grace" inputMode="numeric" autoComplete="off" defaultValue={policy?.grace_days ?? 0} hint="After the due date" error={fieldErrors.grace_days} />
            <TextField label="Most in all ($, optional)" id="late-cap" inputMode="decimal" autoComplete="off" defaultValue={policy?.cap_cents != null ? dollarsText(policy.cap_cents) : ""} error={fieldErrors.cap} />
            <TextField label="Charge again every (days)" id="late-every" inputMode="numeric" autoComplete="off" defaultValue={policy?.every_days ?? ""} hint="Blank: charged once" error={fieldErrors.every_days} />
            <TextField label="At most (times)" id="late-max" inputMode="numeric" autoComplete="off" defaultValue={policy?.max_count ?? ""} error={fieldErrors.max_count} />
          </div>
        )}
        {kind !== "off" && preview && <p className="rounded-md bg-brand-soft px-3 py-2 text-sm">{lateFeeWords(preview)}.</p>}
        {/* review I-1: a policy is charged only on invoices sent after it took effect (the server sets since) */}
        <p className="meta">
          {policy?.since ? `It applies to invoices sent on or after ${dayWords(policy.since.slice(0, 10))}. ` : ""}
          A new or changed late fee applies only to invoices sent after you save it.
        </p>
        <FormError id="late-fees-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={busy}>
            Save the late fee
          </Button>
          <Saved text={saved} />
        </div>
      </form>
    </section>
  );
}

// ---------------------------------------------------------------- coupons

const couponWords = (c: CouponSummary) => {
  const off = c.kind === "percent" ? `${percentWords(c.value)} off` : `${formatMoney(c.value)} off`;
  const uses = c.max_redemptions ? `Used ${c.used} of ${c.max_redemptions}` : `Used ${c.used}`;
  const each = c.limit_per_contact ? (c.limit_per_contact === 1 ? "once per customer" : `${c.limit_per_contact} times per customer`) : "no limit per customer";
  const dates = [c.starts_on && `from ${dayWords(c.starts_on)}`, c.ends_on && `until ${dayWords(c.ends_on)}`].filter(Boolean).join(" ");
  // Task 35: how long it lasts on a repeating invoice
  // review M-7: the control's own words
  const repeating = c.duration === "forever" ? "every invoice" : c.duration === "months" ? `for ${c.duration_months} month${c.duration_months === 1 ? "" : "s"}` : "first invoice only";
  return { off, rest: [uses, each, dates, `on a repeating invoice: ${repeating}`].filter(Boolean).join(" · ") };
};

export function CouponsCard({ clientId, coupons }: { clientId: number; coupons: CouponSummary[] }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<"percent" | "fixed">("fixed");
  const [duration, setDuration] = useState<"once" | "forever" | "months">("once");
  const [saved, setSaved] = useState("");
  const status = useRef<HTMLParagraphElement>(null);
  const opener = useRef<HTMLButtonElement>(null);

  async function act(run: () => Promise<ActionResult<{ id: number }>>, words: string) {
    setSaved("");
    if (!(await submit(run))) return false;
    setSaved(words);
    status.current?.focus();
    router.refresh();
    return true;
  }
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (field: string) => String(data.get(field) ?? "");
    const ok = await act(
      () =>
        saveCoupon({
          client_id: clientId,
          code: text("coupon-code"),
          kind,
          value: text("coupon-value"),
          max_redemptions: text("coupon-max"),
          limit_per_contact: text("coupon-each"),
          starts_on: text("coupon-starts"),
          ends_on: text("coupon-ends"),
          duration,
          duration_months: text("coupon-months"),
        }),
      `${text("coupon-code").trim().toUpperCase()} added. It is on.`,
    );
    if (ok) setAdding(false);
  }

  return (
    <section aria-labelledby="coupons" className="card flex min-w-0 flex-col gap-3 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="coupons" className="section-title">
          Coupons
        </h2>
        {!adding && (
          <Button ref={opener} type="button" variant="outline" size="sm" onClick={() => (setSaved(""), setAdding(true))}>
            <Plus aria-hidden="true" />
            New coupon
          </Button>
        )}
      </div>
      <p className="meta">A customer&apos;s coupon comes off after the invoice&apos;s own discount. Off, a coupon no longer applies; invoices that used it keep it.</p>
      {adding && (
        <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3 rounded-md border p-3">
          <div className="grid grid-cols-2 gap-3">
            <TextField label="Code" id="coupon-code" autoComplete="off" maxLength={30} placeholder="SAVE5" className="h-9 rounded-md border border-input bg-card px-3 text-sm uppercase aria-invalid:border-destructive" autoFocus error={fieldErrors.code} />
            <SelectField label="Takes off" id="coupon-kind" value={kind} onChange={(e) => setKind(e.target.value as "percent" | "fixed")}>
              <option value="fixed">An amount</option>
              <option value="percent">A percent</option>
            </SelectField>
            <TextField label={kind === "fixed" ? "Amount ($)" : "Percent"} id="coupon-value" inputMode="decimal" autoComplete="off" placeholder={kind === "fixed" ? "5.00" : "10"} error={fieldErrors.value} />
            <TextField label="Uses in all (optional)" id="coupon-max" inputMode="numeric" autoComplete="off" error={fieldErrors.max_redemptions} />
            <TextField label="Uses per customer (optional)" id="coupon-each" inputMode="numeric" autoComplete="off" defaultValue="1" error={fieldErrors.limit_per_contact} />
            <span />
            <TextField label="Starts (optional)" id="coupon-starts" type="date" error={fieldErrors.starts_on} />
            <TextField label="Ends (optional)" id="coupon-ends" type="date" error={fieldErrors.ends_on} />
          </div>
          {/* Task 35: how long it lasts on a repeating invoice (a one-time invoice always takes it once) */}
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1 text-sm font-medium">On a repeating invoice</legend>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              {(["once", "forever", "months"] as const).map((value) => (
                <label key={value} className="flex min-h-6 items-center gap-2 text-sm">
                  <input type="radio" name="coupon-duration" value={value} className="size-4" checked={duration === value} onChange={() => setDuration(value)} />
                  {value === "once" ? "First invoice only" : value === "forever" ? "Every invoice" : "For a number of months"}
                </label>
              ))}
            </div>
            {duration === "months" && (
              <div className="w-40">
                <TextField label="Months" id="coupon-months" inputMode="numeric" autoComplete="off" defaultValue="3" error={fieldErrors.duration_months} />
              </div>
            )}
            <p className="meta">A one-time invoice always takes it once.</p>
          </fieldset>
          <FormError id="coupon-form-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy}>
              Add the coupon
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => (setAdding(false), queueMicrotask(() => opener.current?.focus()))}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {coupons.length === 0 ? (
        <p className="text-sm">No coupons yet.</p>
      ) : (
        <ul aria-label="Coupons" className="flex flex-col divide-y rounded-md border">
          {coupons.map((c) => {
            const words = couponWords(c);
            return (
              <li key={c.id} className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
                <span className="font-semibold tracking-wide">{c.code}</span>
                <span className="min-w-0 flex-1">
                  {words.off}
                  <span className="meta block">{words.rest}</span>
                </span>
                <Chip tone={c.active ? "success" : "neutral"} dot>
                  {c.active ? "On" : "Off"}
                </Chip>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy && !adding}
                  aria-label={`${c.active ? "Turn off" : "Turn on"} ${c.code}`}
                  onClick={() => act(() => setCouponActive({ coupon_id: c.id, active: !c.active }), `${c.code} is ${c.active ? "off" : "on"}.`)}
                >
                  {c.active ? "Turn off" : "Turn on"}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {!adding && <FormError id="coupons-error" message={error} />}
      <Saved text={saved} focusRef={status} />
    </section>
  );
}

// ---------------------------------------------------------------- saved items

export function SavedItemsCard({ clientId, items }: { clientId: number; items: ItemSummary[] }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [saved, setSaved] = useState("");
  const status = useRef<HTMLParagraphElement>(null);

  async function act(run: () => Promise<ActionResult<{ id: number }>>, words: string, form?: HTMLFormElement) {
    setSaved("");
    if (!(await submit(run))) return;
    form?.reset();
    setSaved(words);
    status.current?.focus();
    router.refresh();
  }
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("item-name") ?? "").trim();
    void act(() => saveInvoiceItem({ client_id: clientId, name, price: String(data.get("item-price") ?? ""), taxable: data.get("item-taxed") === "on" }), `${name || "The item"} saved.`, form);
  }

  return (
    <section aria-labelledby="saved-items" className="card flex min-w-0 flex-col gap-3 p-5">
      <h2 id="saved-items" className="section-title">
        Saved items
      </h2>
      <p className="meta">Pick them into an invoice&apos;s lines instead of typing them each time.</p>
      {items.length === 0 ? (
        <p className="text-sm">No saved items yet.</p>
      ) : (
        <ul aria-label="Saved items" className="flex flex-col divide-y rounded-md border">
          {items.map((item) => (
            <li key={item.id} className="flex min-h-12 items-center gap-3 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 break-words">{item.name}</span>
              <span className="tabular-nums">{formatMoney(item.unit_cents)}</span>
              <span className="meta w-20 text-right">{item.taxable ? "Taxed" : "Not taxed"}</span>
              <Button type="button" variant="ghost" size="icon" disabled={busy} aria-label={`Remove ${item.name}`} onClick={() => act(() => removeInvoiceItem({ item_id: item.id }), `${item.name} removed.`)}>
                <Trash2 aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] items-end gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto_auto]">
        <TextField label="Item" id="item-name" autoComplete="off" maxLength={200} placeholder="Service call" error={fieldErrors.name} />
        <TextField label="Price ($)" id="item-price" inputMode="decimal" autoComplete="off" placeholder="89.00" error={fieldErrors.price} />
        <label className="flex min-h-9 items-center gap-2 text-sm">
          <input type="checkbox" name="item-taxed" className="size-4" defaultChecked />
          Taxed
        </label>
        <Button type="submit" variant="outline" disabled={busy} className="w-fit">
          <Plus aria-hidden="true" />
          Save the item
        </Button>
      </form>
      <FormError id="saved-items-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <Saved text={saved} focusRef={status} />
    </section>
  );
}
