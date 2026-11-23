"use client";

import { type FormEvent, useId } from "react";
import { useActionStatus } from "@/components/action-status";
import { AppLink } from "@/components/app-link";
import { FocusedError } from "@/components/focused-error";
import { SelectField, TextAreaField, TextField } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { Button } from "@/components/ui/button";
import { addProgramLead, setProgramCandidate } from "@/lib/actions/grant-programs";
import { STATES } from "@/lib/grants/facts";
import { COVERAGE_WORDS, LEAD_SOURCE_WORDS } from "@/lib/grants/program-words";

// Phase 3 Task 44 (spec §12.2 step 1, §15.7; ruling T44-b): a program lead, added by any staff member from the queue (the Finder's "Add a
// program lead" opens this form there). It joins the queue as new, is never shown as a grant, and its result is said on the page's status line.
const FIELDS = ["title", "funder_name", "lead_url", "lead_source", "official_url", "jurisdiction", "coverage", "note"];

export function ProgramLeadForm({ clientId }: { clientId: number }) {
  const uid = useId();
  const id = (name: string) => `${uid}${name}`;
  const say = useActionStatus();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const get = (name: string) => String(form.get(id(name)) ?? "");
    const title = get("title").trim();
    const added = await submit(() =>
      addProgramLead({
        client_id: clientId, title, funder_name: get("funder_name"), lead_url: get("lead_url"), lead_source: get("lead_source") as "staff", // checked by the action
        official_url: get("official_url"), jurisdiction: get("jurisdiction") as "", coverage: get("coverage") as "", note: get("note"),
      }),
    );
    if (!added) return;
    formRef.current?.reset();
    say?.(`Added ${title} to Programs to verify. Next, staff check it against its official page.`);
  }

  const others = Object.entries(fieldErrors).filter(([key]) => !FIELDS.includes(key)).map(([, words]) => words);
  const err = (name: string) => fieldErrors[name];
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Program name" id={id("title")} autoComplete="off" required maxLength={1000} error={err("title")} />
        <TextField label="Funder (optional)" id={id("funder_name")} autoComplete="off" maxLength={500} error={err("funder_name")} hint="Who runs the program, if you know." />
      </div>
      <TextField label="Where you found it (https)" id={id("lead_url")} type="url" autoComplete="off" required error={err("lead_url")}
        hint="The page that mentions the program. It can be a news article or a listing site; the official page is checked next." />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="How it was found" id={id("lead_source")} defaultValue="" error={err("lead_source")}>
          <option value="" disabled>Choose how</option>
          {Object.entries(LEAD_SOURCE_WORDS).map(([value, words]) => <option key={value} value={value}>{words}</option>)}
        </SelectField>
        <TextField label="Official page (optional)" id={id("official_url")} type="url" autoComplete="off" error={err("official_url")}
          hint="The program owner's own page, if you have it already." />
        <SelectField label="State (optional)" id={id("jurisdiction")} defaultValue="" error={err("jurisdiction")}>
          <option value="">National or not known</option>
          {STATES.map((s) => <option key={s} value={s}>{s}</option>)}
        </SelectField>
        <SelectField label="Kind of program (optional)" id={id("coverage")} defaultValue="" error={err("coverage")}>
          <option value="">Not known yet</option>
          {Object.entries(COVERAGE_WORDS).map(([value, words]) => <option key={value} value={value}>{words}</option>)}
        </SelectField>
      </div>
      <TextAreaField label="Note (optional)" id={id("note")} maxLength={2000} error={err("note")}
        hint="Everyone in your agency reads it, so leave out customers' names." />
      <FocusedError id={id("error")} message={error ? [error, ...others].join(" ") : null} />
      <div>
        <Button type="submit" focusableWhenDisabled disabled={busy}>{busy ? "Adding…" : "Add the lead"}</Button>
      </div>
    </form>
  );
}

// A lead that is not a program to check (spec §12.3): a duplicate of one already listed, or dismissed. Its note says why; it leaves the queue.
export function LeadClose({ clientId, candidateId, title, queueHref }: { clientId: number; candidateId: number; title: string; queueHref: string }) {
  const uid = useId();
  const say = useActionStatus();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function close(status: "duplicate" | "dismissed") {
    if (busy || !formRef.current) return;
    const note = String(new FormData(formRef.current).get(`${uid}note`) ?? "");
    if ((await submit(() => setProgramCandidate({ client_id: clientId, candidate_id: candidateId, status, note }))) === null) return;
    say?.(status === "duplicate" ? `Closed ${title} as a duplicate. It left the queue.` : `Dismissed ${title}. It left the queue.`);
  }

  return (
    <form ref={formRef} method="post" onSubmit={(event) => event.preventDefault()} noValidate className="flex flex-col gap-3">
      <TextAreaField label="Why (optional)" id={`${uid}note`} maxLength={2000} error={fieldErrors.note}
        hint="Such as the program it repeats, or why it is not for our customers. Everyone in your agency reads it." />
      <FocusedError id={`${uid}error`} message={Object.keys(fieldErrors).length > 0 ? null : error} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" focusableWhenDisabled disabled={busy} onClick={() => void close("duplicate")}>It is a duplicate</Button>
        <Button type="button" variant="outline" size="sm" focusableWhenDisabled disabled={busy} onClick={() => void close("dismissed")}>Dismiss it</Button>
      </div>
      <p className="text-sm text-muted-foreground">
        A closed lead leaves <AppLink href={queueHref}>Programs to verify</AppLink> and is never checked.
      </p>
    </form>
  );
}
