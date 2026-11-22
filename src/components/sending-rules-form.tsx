"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { saveMessageLinks, saveSendingRules, setClientPause } from "@/lib/actions/connections";
import { FUNDING_TEXT_WORDS, STATUS_ONLY_TEXT_WORDS } from "@/lib/connectors/ghl-sms/spec";
import { dollarsText, formatMoney, toCents } from "@/lib/money";

// The Connections page's own settings (engine Task 15): the client's sending rules, pausing all of its workflows, and the links its
// messages carry. Owners and admins get forms; everyone else reads the same settings in words.

export type SendingRules = {
  quiet_start: string; // "09:00"
  quiet_end: string;
  sunday_start: string;
  marketing_sms_per_day: number;
  sms_per_day: number;
  hold_all: boolean;
  held_workflow_ids: number[];
  sms_provider: string; // "Text through" (Task 70): twilio or ghl
  email_provider: string | null; // "Send email through" (Task 58): gmail or resend, or none chosen yet
  ai_cap_cents: number; // "AI spending cap" (Task 33): the most AI steps may cost a month on Trifecta's key
};
// This month's AI use (ai_status): whether the client has AI (its plan's tier, the AI add-on, or the agency's own client), and the tier's
// name as the agency sells it, "AI Plus" or "AI Pro" (owners and admins only). `capCents` null: no monthly cap (Ruling EN970, a client of
// Trifecta's own agency), so there is no cap to show or set.
export type AiUse = { addon: boolean; tier: string | null; usedCents: number; capCents?: number | null };

// "$3.40 of $20.00 used this month. AI tier: AI Plus." (GHL row G12), or why AI steps do not run for this client.
export function aiCapLine(capCents: number, use: AiUse | null): string {
  if (!use) return "";
  if (use.capCents === null) return `${formatMoney(use.usedCents)} used this month. No monthly cap: this is one of our own agency's accounts.`;
  const used = `${formatMoney(use.usedCents)} of ${formatMoney(capCents)} used this month.`;
  if (!use.addon) return `${used} This client has no AI on its plan and no AI add-on, so AI steps do not run.`;
  return use.tier ? `${used} AI tier: ${use.tier}.` : used;
}
// An email sender the client can choose, with its line ("Resend: from mail.example.com, for workflows and bulk mail").
export type EmailChoice = { provider: string; line: string };
const NO_EMAIL = "No email account is connected yet. Connect Google or Resend above to send email.";

// "Text through" (Task 70; Task 59 adds Telnyx). Credit-repair clients text through GoHighLevel only (gate 2a, `ghlOnly`); funding accounts
// through either (Ruling EN962), told what their texts are for.
const TEXT_THROUGH: Record<string, string> = { twilio: "Twilio", ghl: "GoHighLevel" };

const box = "size-4 shrink-0 accent-primary";

// "13:00" as "1:00 PM".
export const clock = (hhmm: string) => {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

function Facts({ items }: { items: [string, string][] }) {
  return (
    <dl className="grid grid-cols-[minmax(0,1fr)] gap-x-4 gap-y-2 text-sm sm:grid-cols-[180px_minmax(0,1fr)]">
      {items.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0 [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

// `workflows`: the client's live workflows, each a box. `heldInDeleted`: held workflows that are in Deleted. They get no box: their hold
// stays whatever is saved here (saveSendingRules, final review C-I1) until the workflow is restored, so the form only names them.
export function SendingRulesForm({
  clientId,
  rules,
  workflows,
  heldInDeleted,
  admin,
  statusOnly = false,
  ghlOnly = false,
  emailChoices = [],
  aiUse = null,
}: {
  clientId: number;
  rules: SendingRules;
  emailChoices?: EmailChoice[];
  workflows: { id: number; name: string }[];
  heldInDeleted: { id: number; name: string }[];
  admin: boolean;
  statusOnly?: boolean;
  ghlOnly?: boolean;
  aiUse?: AiUse | null;
}) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const capLine = aiCapLine(rules.ai_cap_cents, aiUse);
  const capped = aiUse?.capCents !== null; // Ruling EN970: our own agency's clients have no cap to set
  const names = new Map([...workflows.map((w) => [w.id, w.name] as const), ...heldInDeleted.map((w) => [w.id, `${w.name} (in Deleted)`] as const)]);
  const alsoHeld = heldInDeleted.map((w) => `${w.name} (in Deleted)`).join(", ");
  const hours = `${clock(rules.quiet_start)} to ${clock(rules.quiet_end)}, from ${clock(rules.sunday_start)} on Sundays, in the contact's time zone`;
  const emailLine = emailChoices.find((c) => c.provider === rules.email_provider)?.line ?? (emailChoices.length ? "Not chosen" : NO_EMAIL);

  if (!admin) {
    return (
      <Facts
        items={[
          ["Send email through", emailLine],
          ["Text through", TEXT_THROUGH[rules.sms_provider] ?? rules.sms_provider],
          ["Texts go out", hours],
          ["Daily limits per contact", `${rules.marketing_sms_per_day} marketing texts, ${rules.sms_per_day} texts in all`],
          ["All messages", rules.hold_all ? "Paused by the owner" : "Not paused"],
          ["Held workflows", rules.held_workflow_ids.map((id) => names.get(id) ?? "A deleted workflow").join(", ") || "None"],
          ...(statusOnly ? [] : ([["AI spending cap", capped ? `${formatMoney(rules.ai_cap_cents)} a month. ${capLine}`.trim() : capLine]] as [string, string][])),
        ]}
      />
    );
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "");
    // an emptied box is no number at all ("Enter a whole number"), never 0
    const whole = (name: string) => (text(name).trim() === "" ? Number.NaN : Number(text(name)));
    setStatus("");
    const saved = await submit(() =>
      saveSendingRules({
        client_id: clientId,
        quiet_start: text("quiet_start"),
        quiet_end: text("quiet_end"),
        sunday_start: text("sunday_start"),
        marketing_sms_per_day: whole("marketing_sms_per_day"),
        sms_per_day: whole("sms_per_day"),
        hold_all: data.get("hold_all") === "on",
        held_workflow_ids: data.getAll("held").map(Number),
        sms_provider: text("sms_provider"),
        // only a change: a stored sender that cannot send now is shown, and saving the other rules keeps it
        ...(text("email_provider") && text("email_provider") !== rules.email_provider && { email_provider: text("email_provider") }),
        // dollars in the box, cents saved; anything that is not an amount is refused in words (NaN)
        ...(!statusOnly && capped && { ai_monthly_cap_cents: toCents(text("ai_monthly_cap_cents")) ?? Number.NaN }),
      }),
    );
    if (!saved) return;
    setStatus("Saved the sending rules.");
    router.refresh();
  }

  const field = (name: string) => ({ id: name, error: fieldErrors[name] ?? null });
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        The widest this app allows: texts from 9:00 AM to 8:00 PM, from 12:00 PM on Sundays, in the contact&apos;s time zone, and per contact at most 3
        marketing texts and 5 texts in all a day. You can make each one stricter, never wider.
      </p>
      <div className="max-w-md">
        {emailChoices.length > 0 ? (
          <SelectField label="Send email through" {...field("email_provider")} defaultValue={rules.email_provider ?? ""}>
            {rules.email_provider === null && <option value="">Choose an account</option>}
            {emailChoices.map((c) => (
              <option key={c.provider} value={c.provider}>{c.line}</option>
            ))}
          </SelectField>
        ) : (
          <p className="text-sm">{NO_EMAIL}</p>
        )}
      </div>
      <div className="max-w-xs">
        <SelectField
          label="Text through"
          {...field("sms_provider")}
          defaultValue={ghlOnly ? "ghl" : rules.sms_provider}
          hint={ghlOnly ? STATUS_ONLY_TEXT_WORDS : statusOnly ? FUNDING_TEXT_WORDS : undefined}
        >
          {(ghlOnly ? ["ghl"] : Object.keys(TEXT_THROUGH)).map((key) => (
            <option key={key} value={key}>{TEXT_THROUGH[key]}</option>
          ))}
        </SelectField>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <TextField label="Texts start at" type="time" {...field("quiet_start")} defaultValue={rules.quiet_start} />
        <TextField label="Texts stop at" type="time" {...field("quiet_end")} defaultValue={rules.quiet_end} />
        <TextField label="On Sundays, texts start at" type="time" {...field("sunday_start")} defaultValue={rules.sunday_start} />
        <TextField label="Marketing texts per contact a day" type="number" min={0} max={3} {...field("marketing_sms_per_day")} defaultValue={rules.marketing_sms_per_day} />
        <TextField label="Texts per contact a day, in all" type="number" min={0} max={5} {...field("sms_per_day")} defaultValue={rules.sms_per_day} />
      </div>
      {/* AI steps are off for funding and credit clients, so they have no cap to set; our own agency's clients have none (EN970) */}
      {!statusOnly && !capped && <p className="meta">AI spending: {capLine}</p>}
      {!statusOnly && capped && (
        <div className="max-w-sm">
          <TextField
            label="AI spending cap each month, in dollars"
            inputMode="decimal"
            autoComplete="off"
            {...field("ai_monthly_cap_cents")}
            defaultValue={dollarsText(rules.ai_cap_cents)}
            hint={`${capLine} At the cap, AI steps stop and take their "If this step fails" choice until the 1st of the month.`.trim()}
          />
        </div>
      )}
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="hold_all" defaultChecked={rules.hold_all} aria-describedby="hold_all-hint" className={`${box} mt-0.5`} />
        <span>
          Pause all messages for this client
          <span id="hold_all-hint" className="block text-muted-foreground">Every text and email waits until you clear this. Workflows keep running their other steps.</span>
        </span>
      </label>
      {(workflows.length > 0 || heldInDeleted.length > 0) && (
        <fieldset aria-describedby={fieldErrors.held_workflow_ids ? "held-error" : undefined} className="flex min-w-0 flex-col gap-1.5">
          <legend className="text-sm font-medium">Hold the messages of these workflows</legend>
          {workflows.map((w) => (
            <label key={w.id} className="flex min-h-6 items-center gap-2 text-sm">
              <input type="checkbox" name="held" value={w.id} defaultChecked={rules.held_workflow_ids.includes(w.id)} className={box} />
              <span className="[overflow-wrap:anywhere]">{w.name}</span>
            </label>
          ))}
          {alsoHeld && (
            <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
              Also held: {alsoHeld}. A workflow in Deleted keeps its hold; restore it to clear the hold.
            </p>
          )}
          <FormError id="held-error" message={fieldErrors.held_workflow_ids ?? null} />
        </fieldset>
      )}
      <FormError id="rules-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <p role="status" className="min-h-5 text-sm">{status}</p>
      <div>
        <Button type="submit" disabled={busy}>Save sending rules</Button>
      </div>
    </form>
  );
}

// Pauses every workflow of the client with a reason, or resumes them with one click (GHL row O16).
export function PauseWorkflowsForm({ clientId, reason, admin }: { clientId: number; reason: string | null; admin: boolean }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const state = reason === null ? "Workflows run as usual." : `Workflows are paused for this client: ${reason}. Nothing runs until they are resumed.`;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const pausing = reason === null;
    setStatus("");
    const saved = await submit(() =>
      setClientPause({ client_id: clientId, paused: pausing, ...(pausing ? { reason: String(new FormData(form).get("pause-reason") ?? "") } : {}) }),
    );
    if (!saved) return;
    if (pausing) form.reset();
    setStatus(pausing ? "Paused every workflow of this client." : "Resumed: runs go on from the step they reached.");
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm">{state}</p>
      {admin && (
        <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
          {reason === null ? (
            <>
              <div className="max-w-md">
                <TextField
                  id="pause-reason"
                  label="Reason"
                  autoComplete="off"
                  maxLength={200}
                  error={fieldErrors.reason ?? null}
                  hint="Everyone who works on this client sees it. New leads still start runs; they wait with the rest."
                />
              </div>
              <div>
                <Button type="submit" disabled={busy}>Pause all workflows</Button>
              </div>
            </>
          ) : (
            <div>
              <Button type="submit" disabled={busy}>Resume</Button>
            </div>
          )}
          <FormError id="pause-error" message={error && !fieldErrors.reason ? error : null} />
        </form>
      )}
      <p role="status" className="min-h-5 text-sm">{status}</p>
    </div>
  );
}

// The booking and review links {{business.booking_link}} and {{business.review_link}} put into messages, exactly as saved.
export function MessageLinksForm({ clientId, bookingUrl, reviewUrl, admin }: { clientId: number; bookingUrl: string | null; reviewUrl: string | null; admin: boolean }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");

  if (!admin) {
    return <Facts items={[["Booking link", bookingUrl ?? "Not set"], ["Review link", reviewUrl ?? "Not set"]]} />;
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setStatus("");
    const saved = await submit(() =>
      saveMessageLinks({ client_id: clientId, booking_url: String(data.get("booking_url") ?? ""), review_url: String(data.get("review_url") ?? "") }),
    );
    if (!saved) return;
    setStatus("Saved the links.");
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField id="booking_url" label="Booking link" type="url" autoComplete="off" error={fieldErrors.booking_url ?? null} defaultValue={bookingUrl ?? ""}
          hint="Where customers book a visit. Leave empty if there is none." />
        <TextField id="review_url" label="Review link" type="url" autoComplete="off" error={fieldErrors.review_url ?? null} defaultValue={reviewUrl ?? ""}
          hint="Where customers leave a review." />
      </div>
      <FormError id="links-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <p role="status" className="min-h-5 text-sm">{status}</p>
      <div>
        <Button type="submit" disabled={busy}>Save links</Button>
      </div>
    </form>
  );
}
