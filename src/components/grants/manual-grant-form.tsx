"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useId, useRef, useState } from "react";
import { useActionStatus } from "@/components/action-status";
import { AppLink } from "@/components/app-link";
import { Section } from "@/components/contact-sections";
import { FocusedError } from "@/components/focused-error";
import { SelectField, TextAreaField, TextField } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { addManualGrant, reviewManualGrant } from "@/lib/actions/grant-opportunities";
import type { Duplicate } from "@/lib/grants/duplicates";
import { CHECK_WHERE } from "@/lib/grants/program-words";
import { DEADLINE_ZONES } from "@/lib/grants/time";

// Add a grant manually (grant spec §9.7; F2; Review Focus 4): the grant's official page, its program and funder, status, dates, award range
// and cost sharing, the funder's deadline in the funder's own words, and its eligibility text and submission notes. The closing time is either
// stated, with the zone the funder states it in, or not stated; a time without a zone is refused. When the Grant Finder already has the grant
// (its official page or opportunity number), the form says so with a link to it and adds nothing; otherwise the new grant's page opens, where
// it shows Unverified: awaiting review. Its rules are written on its requirement review, from its eligibility text. Fix wave B (Minor 2): a
// match by the opportunity number alone (the same funder or website) offers Add anyway, with a note on when to use it. Phase 3 Task 44 (spec
// §4.6; task-44-carries.md carry 2): the new grant's verification screen opens next, where staff record its check of the official page, the
// evidence an Open or Upcoming grant needs before an owner or admin can approve it.
const FIELDS = ["official_url", "opportunity_number", "title", "funder_name", "source_status", "open_date", "close_date", "close_time", "close_tz", "close_date_text",
  "award_floor", "award_ceiling", "cost_sharing", "additional_info_url", "eligibility_text", "submission_text"];

export function ManualGrantForm({ clientId }: { clientId: number }) {
  const router = useRouter();
  const uid = useId();
  const id = (name: string) => `${uid}${name}`;
  const say = useActionStatus();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [stated, setStated] = useState(false);
  const [rolling, setRolling] = useState(false);
  const [duplicates, setDuplicates] = useState<Duplicate[]>([]);
  const [anyway, setAnyway] = useState(false);
  const addAnywayAsked = useRef(false); // Add anyway is a plain button, so Enter in a field never adds anyway
  const base = `/clients/${clientId}/grants`;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const get = (name: string) => String(form.get(id(name)) ?? "");
    const addAnyway = addAnywayAsked.current;
    addAnywayAsked.current = false;
    setDuplicates([]);
    const added = await submit(async () => {
      const result = await addManualGrant({
        client_id: clientId,
        official_url: get("official_url"),
        opportunity_number: get("opportunity_number"),
        title: get("title"),
        funder_name: get("funder_name"),
        source_status: get("source_status") as "open", // checked by the action
        open_date: get("open_date"),
        close_date: get("close_date"),
        rolling,
        close_time: stated ? get("close_time") : "",
        close_tz: stated ? get("close_tz") : "",
        close_date_text: get("close_date_text"),
        award_floor: get("award_floor"),
        award_ceiling: get("award_ceiling"),
        cost_sharing: get("cost_sharing") as "",
        additional_info_url: get("additional_info_url"),
        eligibility_text: get("eligibility_text"),
        submission_text: get("submission_text"),
        add_anyway: addAnyway,
      });
      // the Finder has it: say so and stay on the form
      if (result.ok && "duplicates" in result.data) {
        setDuplicates(result.data.duplicates);
        setAnyway(result.data.anyway);
        return { ok: false, error: "" } as const;
      }
      return result;
    }, true);
    if (!added || !("opportunity_id" in added)) return;
    const check = `${base}/programs/grant/${added.opportunity_id}`;
    say?.(`Added ${get("title").trim()}. Now check it against its official page: follow the steps below, then save.`, check);
    router.push(check);
  }

  const others = Object.entries(fieldErrors).filter(([key]) => !FIELDS.includes(key)).map(([, words]) => words);
  const err = (name: string) => fieldErrors[name];

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      <Section id={id("grant")} title="The grant">
        <TextField label="Official page (https)" id={id("official_url")} type="url" autoComplete="off" required error={err("official_url")}
          hint="The funder's own page for this grant. The Grant Finder is checked for it before anything is added." />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Program name" id={id("title")} autoComplete="off" required maxLength={1000} error={err("title")} />
          <TextField label="Funder" id={id("funder_name")} autoComplete="off" required maxLength={500} error={err("funder_name")} />
          <SelectField label="Status" id={id("source_status")} defaultValue="" error={err("source_status")} hint="As the funder states it today.">
            <option value="" disabled>
              Choose the status
            </option>
            <option value="open">Open</option>
            <option value="upcoming">Upcoming: not open yet</option>
            <option value="closed">Closed</option>
          </SelectField>
          <TextField label="Opportunity number (optional)" id={id("opportunity_number")} autoComplete="off" maxLength={200} error={err("opportunity_number")}
            hint="If the funder numbers it." />
        </div>
        <TextField label="Eligibility page or funding announcement (optional)" id={id("additional_info_url")} type="url" autoComplete="off" error={err("additional_info_url")}
          hint="An official page or document with the eligibility rules. The requirement review asks for it to be read." />
      </Section>

      <Section id={id("dates")} title="Dates and deadline">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Posting date (optional)" id={id("open_date")} type="date" error={err("open_date")} />
          <TextField label="Close date" id={id("close_date")} type="date" error={err("close_date")} disabled={rolling} />
        </div>
        <label className="flex min-h-8 items-center gap-2 text-sm">
          <input type="checkbox" checked={rolling} onChange={(event) => setRolling(event.target.checked)} className="size-4 shrink-0" />
          Rolling: no deadline stated
        </label>
        <fieldset className="flex min-w-0 flex-col gap-2" disabled={rolling}>
          <legend className="mb-1 text-sm font-medium">Time of day</legend>
          {[["Time not stated", false], ["Time stated", true]].map(([words, value]) => (
            <label key={String(value)} className="flex min-h-8 items-center gap-2 text-sm">
              <input type="radio" name={id("stated")} checked={stated === value} onChange={() => setStated(value as boolean)} className="size-4 shrink-0" />
              {words as string}
            </label>
          ))}
          {stated && !rolling && (
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField label="Closing time" id={id("close_time")} type="time" error={err("close_time")} />
              <SelectField label="Time zone" id={id("close_tz")} defaultValue="" error={err("close_tz")} hint="The zone the funder states the time in.">
                <option value="">Choose the time zone</option>
                {DEADLINE_ZONES.map(([tz, words]) => (
                  <option key={tz} value={tz}>
                    {words}
                  </option>
                ))}
              </SelectField>
            </div>
          )}
          {!stated && !rolling && (
            <p className="text-sm text-muted-foreground">
              The grant then shows &ldquo;time not stated&rdquo;, and on its close day it is never called Open.
            </p>
          )}
        </fieldset>
        <TextField label="The funder's deadline words" id={id("close_date_text")} autoComplete="off" maxLength={500} error={err("close_date_text")}
          hint="Quoted from the official page, such as: Applications are due by 5:00 PM Central Time on March 1, 2027." />
      </Section>

      <Section id={id("money")} title="Money">
        <div className="grid gap-4 sm:grid-cols-3">
          <TextField label="Smallest award (optional)" id={id("award_floor")} inputMode="decimal" autoComplete="off" error={err("award_floor")} />
          <TextField label="Largest award (optional)" id={id("award_ceiling")} inputMode="decimal" autoComplete="off" error={err("award_ceiling")} />
          <SelectField label="Cost sharing" id={id("cost_sharing")} defaultValue="" error={err("cost_sharing")}>
            <option value="">Not stated</option>
            <option value="required">Required</option>
            <option value="none">Not required</option>
          </SelectField>
        </div>
      </Section>

      <Section id={id("eligibility")} title="Eligibility and submission">
        <TextAreaField label="The funder's eligibility text (optional)" id={id("eligibility_text")} maxLength={20_000} error={err("eligibility_text")}
          hint="Paste the funder's own words. In the requirement review, each sentence becomes a rule or is marked as no requirement." />
        <TextAreaField label="Submission notes (optional)" id={id("submission_text")} maxLength={5_000} error={err("submission_text")}
          hint="How and where the funder takes applications." />
      </Section>

      {duplicates.length > 0 && (
        <div role="alert" className="flex flex-col gap-1.5 rounded-lg bg-warning-soft px-4 py-3 text-sm text-warning">
          <p className="font-medium">{anyway ? "A grant with this opportunity number is already in the Finder" : "This grant is already in the Finder"}</p>
          <p>{anyway ? "It has the same funder or website. Nothing was added. Open it there:" : "Nothing was added. Open it there instead:"}</p>
          <ul className="flex flex-col gap-1">
            {duplicates.map((d) => (
              <li key={d.id} className="[overflow-wrap:anywhere]">
                <AppLink href={`${base}/${d.id}`}>{d.title}</AppLink>
              </li>
            ))}
          </ul>
          {anyway && (
            <div className="flex flex-col items-start gap-1.5 pt-1">
              <p>If it is a different grant that shares the number, add it anyway. An owner or admin reviews it before it shows as open.</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                focusableWhenDisabled
                disabled={busy}
                onClick={() => {
                  addAnywayAsked.current = true;
                  formRef.current?.requestSubmit();
                }}
              >
                Add anyway
              </Button>
            </div>
          )}
        </div>
      )}
      <FocusedError id={id("error")} message={error ? [error, ...others].join(" ") : null} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" focusableWhenDisabled disabled={busy}>
          {busy ? "Adding…" : "Add grant"}
        </Button>
        <p className="text-sm text-muted-foreground">Next, you check it against its official page. It shows as Unverified until an owner or admin approves that check.</p>
      </div>
    </form>
  );
}

// An owner's or admin's decision on a grant entered by hand (spec §9.7), on the Review page: a note on what was checked on the official
// page, then Approve (verified until its 30-day re-check) or Reject (its author is told). `again`: past its re-check, approving starts a
// new 30 days. Task 28c fix round 1 (ruling T28c-a, 26b M-8): one of a list of equal decisions, so Approve is not the page's primary action.
// Task 44 (carry 9): a refusal for want of staff's check links to the grant's verification screen (`checkHref`), where staff record it.
export function GrantDecision({ clientId, grant, again = false, checkHref, approveOff = null, onDone }: {
  clientId: number; grant: { id: number; title: string }; again?: boolean; checkHref?: string; onDone: (notice: string) => void;
  approveOff?: string | null; // FR-3 (L26): why Approve is off (approveOff), a refusal it could only meet
}) {
  const uid = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function decide(state: "approved" | "rejected") {
    if (busy || !formRef.current) return;
    const note = String(new FormData(formRef.current).get(`${uid}note`) ?? "");
    if ((await submit(() => reviewManualGrant({ client_id: clientId, opportunity_id: grant.id, state, note }))) === null) return;
    onDone(state === "approved" ? `Approved ${grant.title}. It is verified until its re-check, and its applications are checked again.` : `Rejected ${grant.title}. Its author is told.`);
  }

  return (
    <form ref={formRef} method="post" onSubmit={(event) => event.preventDefault()} noValidate className="flex min-w-0 flex-col gap-2">
      <TextAreaField label="Note" id={`${uid}note`} maxLength={2000} error={fieldErrors.note}
        hint={again ? "What you checked on the official page this time. Approving sets its next re-check." : "What you checked on the official page. Its author reads it."} />
      <FocusedError id={`${uid}error`} message={Object.keys(fieldErrors).length > 0 ? null : error} />
      {checkHref && error?.endsWith(CHECK_WHERE) && <AppLink href={checkHref} className="w-fit text-sm">Open its verification screen</AppLink>}
      <div className="flex flex-wrap gap-2">
        {/* focusable when off, so a screen reader reaches it and hears why (aria-describedby); dimmed as a disabled one is */}
        <Button type="button" size="sm" variant="outline" focusableWhenDisabled disabled={busy || approveOff !== null} aria-describedby={approveOff ? `${uid}off` : undefined}
          className={approveOff ? "cursor-not-allowed opacity-50" : undefined} onClick={() => void decide("approved")}>
          {again ? "Approve again" : "Approve"}
        </Button>
        <Button type="button" size="sm" variant="outline" focusableWhenDisabled disabled={busy} onClick={() => void decide("rejected")}>
          Reject
        </Button>
      </div>
      {approveOff && <p id={`${uid}off`} className="text-sm text-muted-foreground">{approveOff}</p>}
    </form>
  );
}

// The Review page's list of grants entered by hand (waiting, or past their re-check), with the notice of the last decision above it: an
// item that leaves the list on a decision takes nothing of the notice with it. Task 44 (carries 9 to 11): `check`, what staff recorded of its
// official page (or that nothing is), beside the decision; `checkHref`, its verification screen; `waiting`, a re-check that only staff's new
// check of the page can settle, so it says so in place of a decision that could only be refused.
export function GrantQueue({ clientId, items, again = false, empty }: {
  clientId: number;
  items: { id: number; title: string; funder: string | null; officialUrl: string | null; when: string; check?: ReactNode; checkHref?: string; waiting?: boolean; approveOff?: string | null }[];
  again?: boolean;
  empty: string;
}) {
  const [done, setDone] = useState("");
  return (
    <>
      <p role="status" className="text-sm font-medium empty:hidden">{done}</p>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="flex flex-col">
          {items.map((g) => (
            <li key={g.id} className="flex min-w-0 flex-col gap-2 border-b py-4 first:pt-0 last:border-b-0 last:pb-0">
              <div className="flex min-w-0 flex-col gap-0.5">
                <AppLink href={`/clients/${clientId}/grants/${g.id}`} className="w-fit font-medium [overflow-wrap:anywhere]">{g.title}</AppLink>
                <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{[g.funder, g.when].filter(Boolean).join(" · ")}</p>
                {g.officialUrl && (
                  <a href={g.officialUrl} target="_blank" rel="noopener noreferrer" className="w-fit text-sm underline underline-offset-2 [overflow-wrap:anywhere]">
                    {g.officialUrl}
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                )}
              </div>
              {g.check}
              {g.waiting ? (
                <p className="text-sm">
                  Waiting for staff to check its official page again.{" "}
                  {g.checkHref && <AppLink href={g.checkHref}>Open its verification screen</AppLink>}
                </p>
              ) : (
                <GrantDecision clientId={clientId} grant={g} again={again} checkHref={g.checkHref} approveOff={g.approveOff ?? null} onDone={setDone} />
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
