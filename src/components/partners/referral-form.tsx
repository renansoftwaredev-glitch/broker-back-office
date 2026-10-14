"use client";

import { Info, Send, ShieldCheck } from "lucide-react";
import { useActionState, useEffect, useRef } from "react";
import { control, FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { PORTAL_BUTTON } from "@/components/partners/portal-frame";
import type { ReferralState } from "@/lib/partners/referral-form";

// The referral form (Task 94b; spec §9.7, mockups mock-partner-refer and mock-referral-link): the partner's "Refer a business" and the
// owner's own form on a partner's link. A server action, so it works without JavaScript; a refused post comes back with the reason by each
// field and every entry kept, and focus moves to the first field to fix. Business owners only: no consumer, credit-repair or texting choice.

type Props = {
  action: (state: ReferralState, form: FormData) => Promise<ReferralState>;
  source: "form" | "link";
  purposes: readonly string[];
  ticks: { owner: string; consent: string };
  program: string;
  csrf?: string;
};

const INPUT = `h-11 w-full ${control} text-base`;

export function ReferralForm({ action, source, purposes, ticks, program, csrf }: Props) {
  const [state, formAction, pending] = useActionState(action, {});
  const formRef = useRef<HTMLFormElement>(null);
  const v = state.values ?? {};
  const f = state.fields ?? {};
  const owner = source === "form";

  // after a refused post, the first field to fix gets focus (its message is read with it), else the form's message
  useEffect(() => {
    if (!state.error) return;
    const first = formRef.current?.querySelector<HTMLElement>("[aria-invalid=true]") ?? document.getElementById("referral-error");
    first?.focus();
  }, [state]);

  return (
    <form ref={formRef} method="post" action={formAction} className="card grid gap-x-5 gap-y-4 p-5 sm:grid-cols-2 md:p-6" noValidate>
      {csrf && <input type="hidden" name="csrf" value={csrf} />}
      {!owner && (
        // a field people never see: a bot that fills it gets the thank-you page and nothing is stored
        <div aria-hidden="true" className="absolute -left-[9999px] size-px overflow-hidden">
          <label>
            Website
            <input name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
          </label>
        </div>
      )}
      {state.error && (
        <div id="referral-error" tabIndex={-1} className="sm:col-span-2">
          <FormError id="referral-error-text" message={state.error} />
        </div>
      )}
      {owner && <h2 className="section-title sm:col-span-2">The business owner</h2>}
      <TextField label={owner ? "First name" : "Your first name"} id="first_name" autoComplete={owner ? "off" : "given-name"} required maxLength={50} defaultValue={v.first_name} error={f.first_name} className={INPUT} />
      <TextField label={owner ? "Last name" : "Your last name"} id="last_name" autoComplete={owner ? "off" : "family-name"} required maxLength={50} defaultValue={v.last_name} error={f.last_name} className={INPUT} />
      <div className="sm:col-span-2">
        <TextField label="Business name" id="business_name" autoComplete={owner ? "off" : "organization"} required maxLength={200} defaultValue={v.business_name} error={f.business_name} className={INPUT} />
      </div>
      <TextField label="Email" id="email" type="email" autoComplete={owner ? "off" : "email"} required maxLength={254} defaultValue={v.email} error={f.email} className={INPUT} />
      <TextField label="Phone" id="phone" type="tel" autoComplete={owner ? "off" : "tel"} required maxLength={20} defaultValue={v.phone} error={f.phone} hint="A US number, like (312) 555-0101." className={INPUT} />
      <div className="sm:col-span-2">
        {/* key: a select keeps its first default when React resets the form after a post, so a refused post remounts it with the kept choice */}
        <SelectField key={v.purpose ?? ""} label="What are the funds for?" id="purpose" required defaultValue={v.purpose ?? ""} error={f.purpose} className={INPUT}>
          <option value="" disabled>
            Choose one
          </option>
          {purposes.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </SelectField>
      </div>
      <div className="sm:col-span-2">
        <TextAreaField
          label={owner ? "Notes (optional)" : "Anything we should know? (optional)"}
          id="notes"
          maxLength={1000}
          rows={4}
          defaultValue={v.notes}
          error={f.notes}
          hint="Do not include Social Security, card or account numbers."
          className={`min-h-28 w-full py-2.5 ${control} text-base`}
        />
      </div>
      {owner && <h2 className="section-title mt-2 sm:col-span-2">Before you send</h2>}
      <Tick name="owner_tick" text={ticks.owner} error={f.owner_tick} checked={v.owner_tick === "on"} />
      <Tick name="consent_tick" text={ticks.consent} error={f.consent_tick} checked={v.consent_tick === "on"} />
      {owner ? (
        <p className="flex items-start gap-2.5 rounded-lg bg-info-soft px-4 py-3 text-sm text-info sm:col-span-2">
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {`We email the owner to confirm. ${program} never texts about funding.`}
        </p>
      ) : null}
      <div className="flex flex-col gap-3 sm:col-span-2">
        <div>
          <button type="submit" disabled={pending} className={`${PORTAL_BUTTON} ${owner ? "sm:w-auto" : ""}`}>
            <Send aria-hidden="true" />
            {pending ? "Sending..." : owner ? "Send referral" : "Send my details"}
          </button>
        </div>
        {!owner && (
          <p className="meta flex items-start gap-2">
            <ShieldCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {`We never text you about funding. Your details go only to ${program}.`}
          </p>
        )}
      </div>
    </form>
  );
}

function Tick({ name, text, error, checked }: { name: string; text: string; error?: string; checked: boolean }) {
  return (
    <div className="flex flex-col gap-1.5 sm:col-span-2">
      <label
        htmlFor={name}
        className="flex cursor-pointer items-start gap-3 rounded-lg border bg-surface-2 px-4 py-3.5 text-sm leading-[1.375rem] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring has-[[aria-invalid=true]]:border-destructive"
      >
        <input
          type="checkbox"
          id={name}
          name={name}
          defaultChecked={checked}
          required
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${name}-error` : undefined}
          className="mt-0.5 size-[1.125rem] shrink-0 accent-primary"
        />
        <span>{text}</span>
      </label>
      <FormError id={`${name}-error`} message={error ?? null} />
    </div>
  );
}
