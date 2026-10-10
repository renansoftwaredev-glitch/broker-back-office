"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Collapsible } from "@/components/collapsible";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { saveCommissionRule } from "@/lib/actions/lenders";
import { FUNDING_PRODUCTS } from "@/lib/funding/authorizations";
import { BASIS_LABELS, COMMISSION_BASES, type CommissionRuleRow, commissionRuleWords } from "@/lib/funding/lenders";

// An agreement's commission rules (Funding Task 21, spec §5.3): Trifecta's money, so the page renders this only for members with money
// access (owners, admins, staff with the money grant), and the database hides the rows from everyone else.

const percentText = (bp: number | null) => (bp === null ? "" : String(bp / 100));

// The rules of one agreement, each in words with its edit form, and the form that adds one.
export function CommissionRules({ clientId, agreementId, label, rules }: { clientId: number; agreementId: number; label: string; rules: CommissionRuleRow[] }) {
  return (
    <div className="flex flex-col gap-3">
      {rules.length === 0 ? (
        <p className="meta">No commission rules for {label} yet.</p>
      ) : (
        <ul className="flex flex-col gap-3" aria-label={`Commission rules of ${label}`}>
          {rules.map((r, i) => (
            <li key={r.id} className="flex flex-col gap-2 rounded-md border p-3">
              <dl className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
                {commissionRuleWords(r).map(([term, value]) => (
                  <div key={term} className="contents">
                    <dt className="text-muted-foreground">{term}</dt>
                    <dd className="min-w-0 [overflow-wrap:anywhere]">{value}</dd>
                  </div>
                ))}
              </dl>
              <Collapsible flat title={`Edit rule ${i + 1} of ${label}`}>
                <CommissionRuleForm clientId={clientId} agreementId={agreementId} rule={r} />
              </Collapsible>
            </li>
          ))}
        </ul>
      )}
      <Collapsible flat title={`Add a commission rule to ${label}`}>
        <CommissionRuleForm clientId={clientId} agreementId={agreementId} rule={null} />
      </Collapsible>
    </div>
  );
}

function CommissionRuleForm({ clientId, agreementId, rule: r }: { clientId: number; agreementId: number; rule: CommissionRuleRow | null }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const p = r ? `rule-${r.id}-` : `rule-new-${agreementId}-`;
  const field = (name: string) => ({ id: `${p}${name}`, error: fieldErrors[name] ?? null });

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(`${p}${name}`) ?? "");
    setStatus("");
    const saved = await submit(() =>
      saveCommissionRule({
        client_id: clientId,
        agreement_id: agreementId,
        ...(r ? { id: r.id } : {}),
        product: text("product"),
        position: text("position"),
        rate: text("rate"),
        basis: text("basis"),
        payout_timing: text("payout_timing"),
        payout_days: text("payout_days"),
        renewal_rate: text("renewal_rate"),
        section_ref: text("section_ref"),
      }),
    );
    if (!saved) return;
    if (!r) form.reset();
    setStatus(r ? "Saved the rule." : "Added the rule.");
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField label="Product" {...field("product")} defaultValue={r?.product ?? ""}>
          <option value="">Every product</option>
          {FUNDING_PRODUCTS.map((product) => (
            <option key={product} value={product}>
              {product}
            </option>
          ))}
        </SelectField>
        <TextField label="Funding position" inputMode="numeric" {...field("position")} defaultValue={r?.position ?? ""} hint="1 for a first position; blank for any" />
        <TextField label="Rate (%)" inputMode="decimal" {...field("rate")} defaultValue={percentText(r?.rate_bp ?? null)} hint="As the agreement states it, such as 3 or 2.5" />
        <SelectField label="Paid on" {...field("basis")} defaultValue={r?.basis ?? ""}>
          <option value="">Not stated</option>
          {COMMISSION_BASES.map((b) => (
            <option key={b} value={b}>
              {BASIS_LABELS[b]}
            </option>
          ))}
        </SelectField>
        <TextField label="Payout timing" {...field("payout_timing")} defaultValue={r?.payout_timing ?? ""} maxLength={200} hint="Such as: monthly, after the client's first payment" />
        <TextField label="Paid within (days)" inputMode="numeric" {...field("payout_days")} defaultValue={r?.payout_days ?? ""} />
        <TextField label="Renewal rate (%)" inputMode="decimal" {...field("renewal_rate")} defaultValue={percentText(r?.renewal_rate_bp ?? null)} />
        <TextField label="Agreement section" {...field("section_ref")} defaultValue={r?.section_ref ?? ""} maxLength={100} hint="Such as 5.1" />
      </div>
      <FormError id={`${p}error`} message={error} />
      <p role="status" className="min-h-5 text-sm">
        {status}
      </p>
      <div>
        <Button type="submit" disabled={busy}>
          {r ? "Save rule" : "Add rule"}
        </Button>
      </div>
    </form>
  );
}
