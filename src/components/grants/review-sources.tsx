"use client";

import { ExternalLink } from "lucide-react";
import { useState } from "react";
import { TextField } from "@/components/text-field";

export type SourceItem = { url: string | null; name: string; link: string | null; state: "unread" | "read" | "missing"; retrievedOn: string; reason: string };
const CHOICES = [["unread", "Not read yet"], ["read", "Read in full"], ["missing", "Could not get"]] as const;

// The official sources a requirement review reads (grant spec §9.8; R2): the record's page, each attachment and the linked eligibility page.
// Each is read in full (with the day it was read) or could not be got (with the reason), and the review is complete only when every one is
// read. Its fields are named src-<n>-state, src-<n>-retrieved_on and src-<n>-reason; the editor reads them with the rest of the form.
// A source with no secure address is named without a link.
export function ReviewSources({ sources, today, errors }: { sources: SourceItem[]; today: string; errors: Record<string, string> }) {
  const [states, setStates] = useState(sources.map((s) => s.state));
  return (
    <ul className="flex flex-col">
      {sources.map((s, i) => {
        const state = states[i] ?? "unread";
        return (
          <li key={i} className="border-b py-4 first:pt-0 last:border-b-0 last:pb-0">
            <fieldset className="flex min-w-0 flex-col gap-2">
              <legend className="font-medium [overflow-wrap:anywhere]">{s.name}</legend>
              {s.link ? (
                <a href={s.link} target="_blank" rel="noopener noreferrer" className="inline-flex w-fit items-center gap-1 text-sm underline underline-offset-2 [overflow-wrap:anywhere]">
                  {s.link}
                  <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
                  <span className="sr-only">(opens in a new tab)</span>
                </a>
              ) : (
                <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{s.url ? `${s.url} (no secure link from the source)` : "The source gives no address for it."}</p>
              )}
              <div className="flex flex-wrap gap-x-5 gap-y-1">
                {CHOICES.map(([value, words]) => (
                  <label key={value} className="flex min-h-8 items-center gap-2 text-sm">
                    <input type="radio" name={`src-${i}-state`} value={value} checked={state === value}
                      onChange={() => setStates((all) => all.map((v, j) => (j === i ? value : v)))} className="size-4 shrink-0" />
                    {words}
                  </label>
                ))}
              </div>
              {state === "read" && (
                <div className="max-w-56">
                  <TextField label="Read on" id={`src-${i}-retrieved_on`} type="date" max={today} defaultValue={s.retrievedOn || today} error={errors[`sources.${i}.retrieved_on`]} />
                </div>
              )}
              {state === "missing" && (
                <TextField label="Why it could not be got" id={`src-${i}-reason`} defaultValue={s.reason} maxLength={500} autoComplete="off" error={errors[`sources.${i}.reason`]}
                  hint="Such as: the link returns an error, or the funder sends it only on request." />
              )}
            </fieldset>
          </li>
        );
      })}
    </ul>
  );
}
