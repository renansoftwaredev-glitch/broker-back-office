"use client";

import { type FormEvent, useId, useState } from "react";
import { FocusedError } from "@/components/focused-error";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { stopEnterSubmit, useSubmit } from "@/components/use-submit";
import { addWatchedPage, setWatchedPage } from "@/lib/actions/grants";

// Phase 3 Task 48a (gate-3d-review.md I-1, spec §5.7, §14): the platform owner's "Watch a page" on Sources, under Watched pages. Only the
// platform owner gets it (the page reads public.is_platform_owner()); grant_watched_page_add refuses anyone else (GR030), a source whose terms
// do not allow automatic checks or a page off its site (GR042), and a public grant (22023, M-2), each in its words. `sources`: the approved
// sources whose terms allow automatic checks; `programs`: the staff programs the owner reads. The refreshed page lists the page below.
export function WatchedPageForm({ clientId, sources, programs }: {
  clientId: number;
  sources: readonly { key: string; name: string }[];
  programs: readonly { id: number; title: string }[];
}) {
  const uid = useId();
  const id = (field: string) => `${uid}${field}`;
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [kind, setKind] = useState<"program" | "list">("program");
  const [done, setDone] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const url = String(form.get(id("url")) ?? "");
    setDone("");
    const added = await submit(() =>
      addWatchedPage({
        client_id: clientId, source_key: String(form.get(id("source")) ?? ""), url,
        opportunity_id: kind === "program" ? Number(form.get(id("program")) ?? 0) : null,
      }),
    );
    if (added) {
      formRef.current?.reset();
      setKind("program");
      setDone(`Added ${url.trim()} to the watched pages.`);
    }
  }

  if (sources.length === 0) {
    return <p className="text-sm text-muted-foreground">No approved source allows automatic checks yet, so no page can be watched.</p>;
  }
  return (
    <form ref={formRef} aria-label="Watch a page" onSubmit={(event) => void onSubmit(event)} onKeyDown={stopEnterSubmit} noValidate className="flex max-w-2xl flex-col gap-4">
      <SelectField label="Source" id={id("source")} hint="The source whose terms allow automatic checks of its site." error={fieldErrors.source_key}>
        {sources.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
      </SelectField>
      <TextField label="Address" id={id("url")} type="url" inputMode="url" autoComplete="off" maxLength={2000}
        hint="The page's address on the source's own site, starting with https://" error={fieldErrors.url} />
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">What the page is</legend>
        <label className="flex min-h-6 items-start gap-2 text-sm">
          <input type="radio" name={id("kind")} value="program" checked={kind === "program"} onChange={() => setKind("program")} className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0">
            <span className="font-medium">A program&apos;s page</span>
            <span className="block text-muted-foreground">A change flags the program and tells its last verifier and the agency&apos;s owners and admins.</span>
          </span>
        </label>
        <label className="flex min-h-6 items-start gap-2 text-sm">
          <input type="radio" name={id("kind")} value="list" checked={kind === "list"} onChange={() => setKind("list")} className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0">
            <span className="font-medium">A list of programs</span>
            <span className="block text-muted-foreground">A change tells the platform owner to look for new programs and add each as a program lead.</span>
          </span>
        </label>
      </fieldset>
      {kind === "program" &&
        (programs.length === 0 ? (
          <>
            <p className="text-sm text-muted-foreground">No program staff verified yet. Add one on Programs to verify first.</p>
            <FormError id={id("program-error")} message={fieldErrors.opportunity_id ?? null} />
          </>
        ) : (
          <SelectField label="Program" id={id("program")} error={fieldErrors.opportunity_id}>
            {programs.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </SelectField>
        ))}
      <FocusedError id={id("error")} message={Object.keys(fieldErrors).length > 0 ? null : error} />
      <p role="status" className="text-sm font-medium empty:hidden">{done}</p>
      <div>
        <Button type="submit" variant="outline" focusableWhenDisabled disabled={busy}>
          {busy ? "Adding…" : "Watch this page"}
        </Button>
      </div>
    </form>
  );
}

// "Stop watching" on a watched page, or "Watch again" on one no longer watched: the platform owner's only (grant_watched_page_set, GR030).
// The refreshed page shows the page's new state; a refusal shows here in its words. Fix round 1 (m-2): a retired program's stopped page says
// why in place of Watch again, which grant_watched_page_set refuses for it (22023).
export function WatchedPageToggle({ clientId, pageId, active, url, retired }: { clientId: number; pageId: number; active: boolean; url: string; retired: boolean }) {
  const uid = useId();
  const { busy, error, submit } = useSubmit();
  if (retired && !active) return <p className="text-sm">This program is retired, so its page is no longer watched.</p>;
  return (
    <div className="flex flex-col gap-1">
      <div>
        <Button type="button" size="sm" variant="outline" focusableWhenDisabled disabled={busy} aria-label={`${active ? "Stop watching" : "Watch again"}: ${url}`}
          onClick={() => void submit(() => setWatchedPage({ client_id: clientId, id: pageId, active: !active }))}>
          {active ? "Stop watching" : "Watch again"}
        </Button>
      </div>
      <FocusedError id={`${uid}error`} message={error} />
    </div>
  );
}
