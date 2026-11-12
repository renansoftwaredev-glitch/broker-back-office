"use client";

import { FileText, Package, Plus, Send, Tag, X } from "lucide-react";
import { type FormEvent, type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { dayWords, initialPlan, PlanFields, planInput, planSummary, type PlanState } from "@/components/invoice-plan";
import { Outcome, STATUS_ONLY_HINT, useOneOff } from "@/components/request-payment";
import { FormError, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { checkCoupon, type CouponFacts, type EditorOptions, invoiceEditorOptions, type RepeatPlanRow, saveInvoiceDraft, sendEstimate, sendInvoice, type SplitPlanRow } from "@/lib/actions/payments";
import { dollarsText, formatMoney, toCents } from "@/lib/money";
import { couponDiscount, type Discount, invoiceTotals, lateFeeWords, type Line, percentWords, rateWords } from "@/lib/payments/invoice-math";
import { addDays, localDate } from "@/lib/time";

// The invoice editor (engine Task 34b; ghl-gaps #10, #19): a new draft, or "Change" on a draft nothing reached a provider for. It opens
// in a modal <dialog> (it traps focus, Escape closes it, and focus goes back to the button that opened it), wide on a computer with the
// totals and the send buttons beside the lines, the full screen on a phone. Lines (what it is, quantity, price, taxed), a saved item
// picked in, the invoice discount (percent or amount), a coupon by its code ("Apply" checks it), the client's tax rates, prices that
// include tax, the due date, title and terms. The totals change while typing (invoice-math, the code the server saves with); only the
// total is announced. "Save draft" keeps it; "Save and send" saves, then sends its link by email or text through the sending rules.
// Task 35: "How it is paid" (InvoicePlan): one payment, split into payments, or repeat, each showing its amounts and dates before it is
// sent; a funding client's plan goes by email only (the funding offer policy). The late fee the customer is told of is said here too.
// Task 36: "Invoice" or "Estimate" (a new draft chooses; a saved one keeps its kind). An estimate has a valid-until day instead of a due
// date, is paid in one payment or a split counted from the day it is accepted (never a repeat), and "Send as estimate" sends its link, where
// the customer accepts or declines it. A funding client's estimate goes by email only.
// Task 92-5 (C89, 34b review M-5): the heading names the customer (inside a modal over the contact page, the only check that it is the right
// one); below the large layout the total also stays in view at the bottom while typing (the totals column sits under the whole form there),
// and the dialog's scroll padding keeps a focused field clear of it (fix round 1, review M-6, WCAG 2.4.11).

export type EditorInvoice = {
  id: number;
  number: string;
  lines: Line[];
  description: string | null;
  total_cents: number;
  discount: Discount | null;
  coupon: Omit<CouponFacts, "id"> | null;
  taxes: { label: string }[];
  tax_inclusive: boolean;
  due_on: string | null;
  title: string | null;
  terms: string | null;
  fee: boolean; // it bills a funding fee: no tax (review I-4), never repeated (Task 35)
  split_plan: SplitPlanRow | null; // Task 35
  repeat_plan: RepeatPlanRow | null;
  one_payment: boolean; // a late fee, or an invoice a repeating one made: paid in one payment
  kind: "invoice" | "estimate"; // Task 36
  expires_on: string | null; // Task 36: an estimate's last valid day
  deposit: boolean; // Task 101: a deposit taken as its own invoice
};

type Row = { key: number; description: string; quantity: string; price: string; taxable: boolean };
type Props = {
  clientId: number;
  contactId: number;
  contactName: string; // the customer, named in the heading
  opportunityId: number | null;
  hasPhone: boolean;
  statusOnly: boolean;
  invoice?: EditorInvoice; // Change; none for a new invoice
  startAs?: "invoice" | "estimate"; // Task 36: what a new draft starts as ("New estimate")
  onClose: (words?: string) => void;
};

let nextKey = 1;
const row = (line?: Partial<Line> & { description?: string }): Row => ({
  key: nextKey++,
  description: line?.description ?? "",
  quantity: String(line?.quantity ?? 1),
  price: line?.unit_cents === undefined ? "" : dollarsText(line.unit_cents),
  taxable: line?.taxable ?? true,
});
const cents = (typed: string) => toCents(typed.trim().replace(/^\$/, "").replaceAll(",", "")) ?? 0;
const whole = (typed: string) => (/^\d{1,4}$/.test(typed.trim()) ? Number(typed) : 0);

export function InvoiceEditor({ clientId, contactId, contactName, opportunityId, hasPhone, statusOnly, invoice, startAs = "invoice", onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const first = useRef<HTMLInputElement>(null);
  const { formRef, busy, error, fieldErrors, offer, notice, status, send, submit } = useOneOff();
  const [options, setOptions] = useState<EditorOptions | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<number | null>(invoice?.id ?? null);
  const [savedNumber, setSavedNumber] = useState<string | null>(invoice?.number ?? null);
  const [rows, setRows] = useState<Row[]>(() =>
    invoice ? (invoice.lines.length ? invoice.lines.map((line) => row(line)) : [row({ description: invoice.description ?? "", unit_cents: invoice.total_cents, taxable: false })]) : [row()],
  );
  const [discountKind, setDiscountKind] = useState<"none" | "percent" | "fixed">(invoice?.discount?.kind ?? "none");
  const [discountValue, setDiscountValue] = useState(
    invoice?.discount ? (invoice.discount.kind === "percent" ? String(invoice.discount.bp / 100) : dollarsText(invoice.discount.cents)) : "",
  );
  const [coupon, setCoupon] = useState(invoice?.coupon ?? null);
  const [couponText, setCouponText] = useState("");
  const [couponError, setCouponError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [labels, setLabels] = useState<string[]>(invoice?.taxes.map((t) => t.label) ?? []);
  const [inclusive, setInclusive] = useState(invoice?.tax_inclusive ?? false);
  const [channel, setChannel] = useState<"sms" | "email">("email");
  const [due, setDue] = useState(invoice?.due_on ?? "");
  const [kind, setKind] = useState<"invoice" | "estimate">(invoice?.kind ?? startAs);
  const [expires, setExpires] = useState(invoice?.expires_on ?? "");
  const [deposit, setDeposit] = useState(invoice?.deposit ?? false);
  const estimate = kind === "estimate";
  const [plan, setPlan] = useState<PlanState>(() => initialPlan(invoice?.split_plan ?? null, invoice?.repeat_plan ?? null, ""));
  const changePlan = (next: Partial<PlanState>) => setPlan((p) => ({ ...p, ...next }));
  const name = invoice?.number;
  // focus moves once React has drawn the change (a new line, a removed one, the coupon put on or taken off)
  const after = useRef<(() => void) | null>(null);
  useEffect(() => {
    const run = after.current;
    after.current = null;
    run?.();
  });

  useEffect(() => {
    dialog.current?.showModal();
    first.current?.focus();
    let live = true;
    invoiceEditorOptions({ client_id: clientId }).then(
      (result) => {
        if (!live) return;
        if (!result.ok) return setLoadError(result.error);
        setOptions(result.data);
        // a new invoice starts with every tax rate chosen (most work is taxed); Change keeps what was chosen
        if (!invoice) setLabels(result.data.taxRates.map((rate) => rate.label));
        // a split starts today, on the client's day
        setPlan((p) => (p.firstDue ? p : { ...p, firstDue: localDate(new Date(), result.data.timezone) }));
      },
      () => live && setLoadError("Could not reach the server. Check your connection and try again."),
    );
    return () => {
      live = false;
    };
  }, [clientId, invoice]);

  const rates = useMemo(() => (options?.taxRates ?? []).filter((rate) => labels.includes(rate.label)), [options, labels]);
  const discount: Discount | null = discountKind === "percent" ? { kind: "percent", bp: Math.min(cents(discountValue), 10_000) } : discountKind === "fixed" ? { kind: "fixed", cents: cents(discountValue) } : null;
  const lines: Line[] = rows.map((r) => ({ description: r.description, quantity: whole(r.quantity), unit_cents: cents(r.price), taxable: r.taxable }));
  const totals = invoiceTotals({ lines, discount, coupon: coupon ? couponDiscount(coupon) : null, taxes: rates, taxInclusive: inclusive });
  // Task 35: a repeat's first due date (the due date, or today plus the default days), and its later invoices without the coupon
  const firstDue = due || (options ? addDays(localDate(new Date(), options.timezone), options.dueDays) : "");
  const plainTotal = coupon ? invoiceTotals({ lines, discount, coupon: null, taxes: rates, taxInclusive: inclusive }).total : totals.total;
  const summary = planSummary(plan, totals.total, estimate);
  const emailOnly = statusOnly && (plan.kind !== "one" || estimate); // the funding offer policy: a plan or an estimate is never offered by text
  const sendBy = emailOnly ? "email" : channel;

  const change = (key: number, values: Partial<Row>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...values } : r)));
  function addLine(line?: Partial<Line>) {
    const made = row(line);
    setRows((all) => [...all, made]);
    after.current = () => document.getElementById(`line-${made.key}-description`)?.focus();
  }
  function removeLine(key: number, index: number) {
    setRows((all) => all.filter((r) => r.key !== key));
    // focus stays in the lines: the line now in this place, else the one before, else "Add a line"
    after.current = () => {
      const left = formRef.current?.querySelectorAll<HTMLInputElement>("[data-line-description]");
      (left?.[Math.min(index, (left?.length ?? 1) - 1)] ?? document.getElementById("add-line"))?.focus();
    };
  }

  async function applyCoupon() {
    setCouponError(null);
    setChecking(true);
    try {
      const result = await checkCoupon({ client_id: clientId, contact_id: contactId, code: couponText, invoice_id: savedId });
      if (result.ok) {
        setCoupon(result.data);
        setCouponText("");
        after.current = () => document.getElementById("coupon-remove")?.focus();
      } else setCouponError(result.fieldErrors?.coupon_code ?? result.error);
    } catch {
      setCouponError("Could not reach the server. Check your connection and try again.");
    }
    setChecking(false);
  }
  function removeCoupon() {
    setCoupon(null);
    after.current = () => document.getElementById("coupon-code")?.focus();
  }

  async function save(andSend: boolean) {
    const form = formRef.current;
    if (!form) return;
    const data = new FormData(form);
    const saved = await submit(() =>
      saveInvoiceDraft({
        client_id: clientId,
        invoice_id: savedId,
        contact_id: contactId,
        opportunity_id: opportunityId,
        lines: rows.map((r) => ({ description: r.description, quantity: r.quantity, price: r.price, taxable: r.taxable })),
        discount_kind: discountKind,
        discount_value: discountValue,
        coupon_code: coupon?.code ?? "",
        tax_labels: invoice?.fee ? [] : labels.filter((label) => options?.taxRates.some((rate) => rate.label === label) ?? true),
        tax_inclusive: inclusive,
        due_on: plan.kind === "split" || estimate ? "" : due,
        kind,
        expires_on: estimate ? expires : "",
        deposit: !estimate && plan.kind === "one" && deposit,
        title: String(data.get("invoice-title") ?? ""),
        terms: String(data.get("invoice-terms") ?? ""),
        plan: invoice?.one_payment ? undefined : planInput(plan),
      }),
    );
    if (!saved) return;
    setSavedId(saved.id); // a second try changes this draft, never makes another
    setSavedNumber(saved.number);
    const dropped = saved.couponDropped ? ` The coupon ${coupon?.code} could not be used just now, so it was left off. Add it and save again to try once more.` : "";
    if (saved.couponDropped) setCoupon(null);
    if (!andSend) return close(`${saved.number} saved as a draft (${formatMoney(saved.total_cents)}).${dropped}`);
    const sent = await send((request_id) => (estimate ? sendEstimate : sendInvoice)({ invoice_id: saved.id, channel: sendBy, request_id }));
    if (sent) close(`${saved.number} was sent by ${sendBy === "sms" ? "text" : "email"}.${dropped}`);
  }
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save(true);
  }
  // QF-6 (QA-3 row 1, GETPAID-F01): Enter in a field is the browser's implicit submission, a click on the form's default button, Save and
  // send, whose submit names that button as its submitter too (Chromium, Firefox and WebKit), so only the key itself can be told apart:
  // it is cancelled. A press of a button still works, Enter in the terms still makes a new line, the coupon field's Enter still applies it.
  function onKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    if (event.key === "Enter" && !event.nativeEvent.isComposing && event.target instanceof HTMLInputElement) event.preventDefault();
  }
  function close(words?: string) {
    dialog.current?.close();
    onClose(words);
  }

  const lineError = (index: number) => ["description", "quantity", "price"].map((field) => fieldErrors[`lines.${index}.${field}`]).find(Boolean) ?? null;
  const formError = error && Object.keys(fieldErrors).length === 0 ? error : null;

  return (
    <dialog
      ref={dialog}
      aria-labelledby="invoice-editor-title"
      onClose={() => onClose()}
      // its top stays put (Task 92-12, C99): centred, the editor moved up by half of what the options added below (the Title, the terms,
      // the due date's hint), and a click on "How it is paid" while they arrived could land on something else
      className="mx-auto mt-[5dvh] mb-auto max-h-[90dvh] w-[min(64rem,calc(100%-2rem))] max-w-none overflow-y-auto overscroll-contain max-lg:[scroll-padding-bottom:4.5rem] rounded-xl border bg-card p-0 text-card-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)] max-sm:mt-0 max-sm:h-dvh max-sm:max-h-none max-sm:w-full max-sm:rounded-none max-sm:border-0"
    >
      <form ref={formRef} method="post" onSubmit={onSubmit} onKeyDown={onKeyDown} noValidate>
        <div className="flex items-start justify-between gap-4 border-b px-5 py-4">
          <div className="min-w-0">
            <h2 id="invoice-editor-title" className="section-title">
              {name ? `Change ${name}` : estimate ? "New estimate" : "New invoice"} for {contactName}
            </h2>
            <p className="meta">Saved as a draft until you send it.</p>
            {!invoice && (
              <fieldset className="mt-2.5">
                <legend className="sr-only">What you are making</legend>
                <div className="inline-flex h-9 overflow-hidden rounded-md border border-input">
                  {(["invoice", "estimate"] as const).map((value) => (
                    <label key={value} className="flex cursor-pointer items-center gap-1.5 border-r border-input px-3.5 text-sm font-medium last:border-r-0 has-[:checked]:bg-primary has-[:checked]:text-primary-foreground has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring">
                      <input
                        type="radio"
                        name="invoice-kind"
                        value={value}
                        className="sr-only"
                        checked={kind === value}
                        onChange={() => {
                          setKind(value);
                          if (value === "estimate" && plan.kind === "repeat") changePlan({ kind: "one" }); // an estimate is never repeated
                        }}
                      />
                      {value === "estimate" && <FileText aria-hidden="true" className="size-4" />}
                      {value === "invoice" ? "Invoice" : "Estimate"}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
          </div>
          <Button type="button" variant="ghost" size="icon" aria-label="Close" onClick={() => close()}>
            <X aria-hidden="true" />
          </Button>
        </div>

        <div className="grid lg:grid-cols-[minmax(0,1fr)_19rem]">
          <div className="flex min-w-0 flex-col gap-5 px-5 py-4">
            <fieldset className="flex min-w-0 flex-col gap-2">
              <legend className="sr-only">Lines</legend>
              <div aria-hidden="true" className="hidden grid-cols-[minmax(0,1fr)_4.5rem_7rem_3.5rem_6rem_2.25rem] gap-2 px-0.5 text-xs font-medium text-muted-foreground md:grid">
                <span>What it is</span>
                <span className="text-right">Qty</span>
                <span className="text-right">Price</span>
                <span className="text-center">Taxed</span>
                <span className="text-right">Amount</span>
                <span />
              </div>
              {rows.map((r, i) => {
                const n = i + 1;
                const p = `line-${r.key}`;
                const problem = lineError(i);
                return (
                  <div key={r.key} role="group" aria-label={`Line ${n}`} className="grid grid-cols-[5rem_minmax(0,1fr)_2.25rem] items-center gap-2 rounded-md border p-2 md:grid-cols-[minmax(0,1fr)_4.5rem_7rem_3.5rem_6rem_2.25rem] md:border-0 md:p-0.5">
                    <input
                      ref={i === 0 ? first : undefined}
                      id={`${p}-description`}
                      data-line-description
                      aria-label={`Line ${n}: what it is`}
                      aria-invalid={fieldErrors[`lines.${i}.description`] ? true : undefined}
                      aria-describedby={problem ? `${p}-error` : undefined}
                      className="col-span-2 h-9 rounded-md border border-input bg-card px-3 text-sm aria-invalid:border-destructive md:col-span-1"
                      maxLength={200}
                      autoComplete="off"
                      value={r.description}
                      onChange={(e) => change(r.key, { description: e.target.value })}
                    />
                    <Button type="button" variant="ghost" size="icon" className="md:order-last" aria-label={`Remove line ${n}`} disabled={rows.length === 1} onClick={() => removeLine(r.key, i)}>
                      <X aria-hidden="true" />
                    </Button>
                    <label className="flex min-w-0 flex-col gap-1">
                      <span aria-hidden="true" className="text-xs font-medium text-muted-foreground md:hidden">
                        Quantity
                      </span>
                    <input
                      aria-label={`Line ${n}: quantity`}
                      aria-invalid={fieldErrors[`lines.${i}.quantity`] ? true : undefined}
                      aria-describedby={problem ? `${p}-error` : undefined}
                      inputMode="numeric"
                      autoComplete="off"
                      className="h-9 rounded-md border border-input bg-card px-3 text-right text-sm tabular-nums aria-invalid:border-destructive"
                      value={r.quantity}
                      onChange={(e) => change(r.key, { quantity: e.target.value })}
                    />
                    </label>
                    <label className="col-span-2 flex min-w-0 flex-col gap-1 md:col-span-1">
                      <span aria-hidden="true" className="text-xs font-medium text-muted-foreground md:hidden">
                        Price
                      </span>
                    <input
                      aria-label={`Line ${n}: price`}
                      aria-invalid={fieldErrors[`lines.${i}.price`] ? true : undefined}
                      aria-describedby={problem ? `${p}-error` : undefined}
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="0.00"
                      className="h-9 rounded-md border border-input bg-card px-3 text-right text-sm tabular-nums aria-invalid:border-destructive"
                      value={r.price}
                      onChange={(e) => change(r.key, { price: e.target.value })}
                    />
                    </label>
                    <label className="flex min-h-6 items-center gap-2 text-sm md:justify-center">
                      <input type="checkbox" className="size-4" aria-label={`Line ${n}: taxed`} checked={r.taxable} onChange={(e) => change(r.key, { taxable: e.target.checked })} />
                      <span aria-hidden="true" className="md:hidden">
                        Taxed
                      </span>
                    </label>
                    <span className="col-span-2 text-right text-sm font-medium tabular-nums md:col-span-1">{formatMoney(lines[i]!.quantity * lines[i]!.unit_cents)}</span>
                    {problem && (
                      <p id={`${p}-error`} role="alert" className="order-last col-span-full text-sm text-destructive">
                        {problem}
                      </p>
                    )}
                  </div>
                );
              })}
              <FormError id="lines-error" message={fieldErrors.lines ?? null} />
              <div className="flex flex-wrap items-center gap-2">
                <Button id="add-line" type="button" variant="outline" size="sm" onClick={() => addLine()}>
                  <Plus aria-hidden="true" />
                  Add a line
                </Button>
                {(options?.items.length ?? 0) > 0 && (
                  <label className="relative inline-flex items-center">
                    <span className="sr-only">Add a saved item</span>
                    <Package aria-hidden="true" className="pointer-events-none absolute left-2.5 size-4 text-muted-foreground" />
                    {/* a set width (C99): the widest saved item's name would size the box, and a box that wraps to its own line when the
                        options arrive moves everything below it */}
                    <select
                      className="h-8 w-48 rounded-md border border-input bg-card pr-2 pl-8 text-sm"
                      value=""
                      onChange={(e) => {
                        const item = options!.items.find((it) => String(it.id) === e.target.value);
                        if (item) addLine({ description: item.name, quantity: 1, unit_cents: item.unit_cents, taxable: item.taxable });
                      }}
                    >
                      <option value="">Add a saved item</option>
                      {options!.items.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name} · {formatMoney(item.unit_cents)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            </fieldset>

            <div className="grid gap-5 sm:grid-cols-2">
              <fieldset className="flex min-w-0 flex-col gap-1.5">
                <legend className="mb-1.5 text-sm font-medium">Discount</legend>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex h-9 overflow-hidden rounded-md border border-input">
                    {(["none", "percent", "fixed"] as const).map((kind) => (
                      <label key={kind} className="flex cursor-pointer items-center border-r border-input px-3 text-sm font-medium last:border-r-0 has-[:checked]:bg-primary has-[:checked]:text-primary-foreground has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring">
                        <input type="radio" name="discount-kind" value={kind} className="sr-only" checked={discountKind === kind} onChange={() => setDiscountKind(kind)} />
                        {kind === "none" ? "None" : kind === "percent" ? "Percent" : "Amount"}
                      </label>
                    ))}
                  </div>
                  {discountKind !== "none" && (
                    <input
                      aria-label={discountKind === "percent" ? "Discount percent" : "Discount amount in dollars"}
                      aria-invalid={fieldErrors.discount_value ? true : undefined}
                      aria-describedby={fieldErrors.discount_value ? "discount-error" : undefined}
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder={discountKind === "percent" ? "10" : "20.00"}
                      className="h-9 w-24 rounded-md border border-input bg-card px-3 text-right text-sm tabular-nums aria-invalid:border-destructive"
                      value={discountValue}
                      onChange={(e) => setDiscountValue(e.target.value)}
                    />
                  )}
                </div>
                <FormError id="discount-error" message={fieldErrors.discount_value ?? null} />
              </fieldset>
              <div className="flex min-w-0 flex-col gap-1.5">
                {coupon ? (
                  <>
                    <span className="text-sm font-medium">Coupon</span>
                    <span className="inline-flex h-8 w-fit items-center gap-1.5 rounded-full bg-success-soft pr-1 pl-3 text-sm font-medium text-success">
                      <Tag aria-hidden="true" className="size-3.5" />
                      {coupon.code} · {coupon.kind === "percent" ? `${percentWords(coupon.value)} off` : `${formatMoney(coupon.value)} off`}
                      <button id="coupon-remove" type="button" aria-label={`Take off the coupon ${coupon.code}`} onClick={removeCoupon} className="inline-flex size-6 items-center justify-center rounded-full hover:bg-card">
                        <X aria-hidden="true" className="size-3.5" />
                      </button>
                    </span>
                  </>
                ) : (
                  <>
                    <label htmlFor="coupon-code" className="text-sm font-medium">
                      Coupon code (optional)
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="coupon-code"
                        autoComplete="off"
                        maxLength={30}
                        aria-invalid={couponError || fieldErrors.coupon_code ? true : undefined}
                        aria-describedby={couponError || fieldErrors.coupon_code ? "coupon-error" : undefined}
                        className="h-9 w-36 rounded-md border border-input bg-card px-3 text-sm uppercase aria-invalid:border-destructive"
                        value={couponText}
                        onChange={(e) => setCouponText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            if (couponText.trim()) void applyCoupon();
                          }
                        }}
                      />
                      <Button type="button" variant="outline" disabled={checking || !couponText.trim()} onClick={applyCoupon}>
                        Apply
                      </Button>
                    </div>
                  </>
                )}
                <FormError id="coupon-error" message={couponError ?? fieldErrors.coupon_code ?? null} />
              </div>
            </div>

            {/* review I-4: a fee invoice is not taxed (its payment is the fee, and the partner's commission is worked out from it) */}
            {invoice?.fee ? (
              <p className="meta">A fee invoice is not taxed.</p>
            ) : (
            <fieldset className="flex min-w-0 flex-col gap-1.5">
              <legend className="mb-1.5 text-sm font-medium">Tax</legend>
              {/* its room is there before the editor's options arrive (Task 92-12, C99): the rates or the "no rates" words fill it, so
                  "How it is paid" below never moves under a click. A phone gets two lines (fix round 1, I1): the "no rates" words wrap
                  there, and so do two rates beside "Prices include tax".
                  ponytail: the room is two lines on a phone and one from 640 px; more rates than fit in it still move the block below. */}
              <div className="flex min-h-6 flex-wrap items-center gap-x-5 gap-y-1 max-sm:min-h-13">
                {options && options.taxRates.length === 0 && <p className="meta">No tax rates yet. Owners and admins add them in Settings → Payments.</p>}
                {options?.taxRates.map((rate) => (
                  <label key={rate.label} className="flex min-h-6 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="size-4"
                      checked={labels.includes(rate.label)}
                      onChange={(e) => setLabels((all) => (e.target.checked ? [...all, rate.label] : all.filter((label) => label !== rate.label)))}
                    />
                    {rate.label} {rateWords(rate.rate_ppm)}
                  </label>
                ))}
                {(options?.taxRates.length ?? 0) > 0 && (
                  <label className="flex min-h-6 items-center gap-2 text-sm">
                    <input type="checkbox" className="size-4" checked={inclusive} onChange={(e) => setInclusive(e.target.checked)} />
                    Prices include tax
                  </label>
                )}
              </div>
              <FormError id="tax-error" message={fieldErrors.tax_labels ?? null} />
            </fieldset>
            )}

            {!invoice?.one_payment && (
              <PlanFields
                plan={plan}
                onChange={changePlan}
                totalCents={totals.total}
                firstDue={firstDue}
                repeatAmounts={{ first: totals.total, withCoupon: totals.total, plain: plainTotal }}
                coupon={coupon}
                canRepeat={!invoice?.fee && !estimate}
                fromAcceptance={estimate}
                fieldErrors={fieldErrors}
              />
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              {estimate ? (
                <TextField
                  label="Valid until (optional)"
                  id="invoice-expires"
                  type="date"
                  value={expires}
                  onChange={(e) => setExpires(e.target.value)}
                  hint={options ? `Left blank, it is valid until ${dayWords(addDays(localDate(new Date(), options.timezone), options.estimateDays))}. After that its link says it expired.` : undefined}
                  error={fieldErrors.expires_on}
                />
              ) : plan.kind !== "split" && (
                <TextField
                  label={plan.kind === "repeat" ? "First due date (optional)" : "Due date (optional)"}
                  id="invoice-due"
                  type="date"
                  value={due}
                  onChange={(e) => setDue(e.target.value)}
                  hint={options ? `Left blank, it is due ${options.dueDays} days from today.` : undefined}
                  error={fieldErrors.due_on}
                />
              )}
              {options && <TextField key={kind} label="Title" id="invoice-title" autoComplete="off" maxLength={60} defaultValue={invoice?.title ?? (estimate ? "Estimate" : options.title)} error={fieldErrors.title} />}
            </div>
            {/* Task 101: a deposit taken as its own invoice: its payment asks for no review and does not mark the job done */}
            {!estimate && plan.kind === "one" && !invoice?.one_payment && (
              <label className="flex min-h-6 items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={deposit} onChange={(e) => setDeposit(e.target.checked)} aria-describedby="invoice-deposit-hint" />
                <span>
                  This is a deposit
                  <span id="invoice-deposit-hint" className="block text-muted-foreground">Paying it does not ask for a review or mark the job done.</span>
                </span>
              </label>
            )}
            {options && (
              <details className="group" open={!!fieldErrors.terms || undefined}>
                <summary className="w-fit cursor-pointer text-sm font-medium">Terms and notes</summary>
                <div className="mt-2">
                  <TextAreaField label="Terms and notes (optional)" id="invoice-terms" maxLength={2000} defaultValue={invoice?.terms ?? options.terms ?? ""} hint="Shown on the invoice, for example how to pay by check." error={fieldErrors.terms} />
                </div>
              </details>
            )}
            {/* Task 35 (the 34b carry): the late fee the customer is told of on the invoice's page; never on a funding fee's invoice, which
                gets no late fee (FX-0 fix round 2, I1) */}
            {options?.lateFee && !invoice?.fee && (
              <p className="meta">
                If it is paid late, a late fee is charged: {lateFeeWords(options.lateFee)}. The customer sees this on the invoice.
              </p>
            )}
            <FormError id="invoice-editor-load" message={loadError} />
          </div>

          <div className="flex flex-col gap-4 border-t bg-muted/40 px-5 py-4 lg:border-t-0 lg:border-l">
            <dl aria-label="Totals" className="flex flex-col gap-1.5 rounded-md border bg-card p-4 text-sm">
              <div className="flex justify-between gap-3">
                <dt>Subtotal</dt>
                <dd className="tabular-nums">{formatMoney(totals.subtotal)}</dd>
              </div>
              {totals.discount > 0 && (
                <div className="flex justify-between gap-3">
                  <dt>Discount{discount?.kind === "percent" ? ` ${percentWords(discount.bp)}` : ""}</dt>
                  <dd className="text-success tabular-nums">−{formatMoney(totals.discount)}</dd>
                </div>
              )}
              {coupon && (
                <div className="flex justify-between gap-3">
                  <dt>Coupon {coupon.code}</dt>
                  <dd className="text-success tabular-nums">−{formatMoney(totals.coupon)}</dd>
                </div>
              )}
              {totals.taxes.map((tax) => (
                <div key={tax.label} className="flex justify-between gap-3">
                  <dt>
                    {tax.label} {rateWords(tax.rate_ppm)}
                    {inclusive ? " (included)" : ""}
                  </dt>
                  <dd className="tabular-nums">{formatMoney(tax.cents)}</dd>
                </div>
              ))}
              <div className="mt-1.5 flex items-baseline justify-between gap-3 border-t pt-2 font-semibold">
                <dt>Total</dt>
                <dd aria-live="polite" aria-atomic="true" className="font-heading text-xl tabular-nums">
                  {formatMoney(totals.total)}
                </dd>
              </div>
            </dl>
            {summary && (
              <p aria-live="polite" className="rounded-md bg-brand-soft px-3.5 py-3 text-sm">
                {summary}
              </p>
            )}
            {hasPhone && !emailOnly ? (
              <fieldset className="flex flex-col gap-1">
                <legend className="mb-1 text-sm font-medium">Send by</legend>
                {(["email", "sms"] as const).map((value) => (
                  <label key={value} className="flex min-h-6 items-center gap-2 text-sm">
                    <input type="radio" name="invoice-channel" value={value} className="size-4" checked={channel === value} onChange={() => setChannel(value)} />
                    {value === "sms" ? "Text" : "Email"}
                  </label>
                ))}
              </fieldset>
            ) : (
              <p className="text-sm">{emailOnly && hasPhone ? (estimate ? "Sent by email: an estimate of this client goes by email." : "Sent by email: a payment plan of this client goes by email.") : "Sent by email: this contact has no phone number."}</p>
            )}
            {statusOnly && hasPhone && <p className="meta">{STATUS_ONLY_HINT}</p>}
            <p className="meta">
              {estimate
                ? "The customer gets a link where they accept or decline it. Accepting makes the invoice, and its payments, at once."
                : "The customer gets the invoice's link, with a Pay button when your payment provider takes cards."}
            </p>
            <Button type="submit" disabled={busy || !options}>
              <Send aria-hidden="true" />
              {estimate ? "Send as estimate" : "Save and send"}
            </Button>
            <Button type="button" variant="outline" disabled={busy || !options} onClick={() => void save(false)}>
              Save draft
            </Button>
            <Outcome id="invoice-editor" error={formError} fieldErrors={fieldErrors} offer={offer} notice={notice} status={status} busy={busy} onEmail={() => (setChannel("email"), void sendAgainByEmail())} />
          </div>
        </div>
        {/* the total in view while typing; screen readers hear it from the totals above (announced there) */}
        <div aria-hidden="true" data-pinned-total className="sticky bottom-0 flex items-baseline justify-between gap-3 border-t bg-card px-5 py-3 font-semibold lg:hidden">
          <span>Total</span>
          <span className="font-heading text-lg tabular-nums">{formatMoney(totals.total)}</span>
        </div>
      </form>
    </dialog>
  );

  // "Send it by email" after a refused text: the same draft, by email
  async function sendAgainByEmail() {
    if (!savedId) return;
    const sent = await send((request_id) => (estimate ? sendEstimate : sendInvoice)({ invoice_id: savedId, channel: "email", request_id }));
    if (sent) close(`${savedNumber ?? (estimate ? "The estimate" : "The invoice")} was sent by email.`);
  }
}
