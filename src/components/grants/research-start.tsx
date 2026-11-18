"use client";

import { useRef, useState } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { startFunderResearch } from "@/lib/actions/grant-research";
import { AiLimitNotice, aiLimitWords } from "./ai-limit-notice";

// What was queued, in words, each source as far as it went (fix round 1, M4): one the platform owner has not approved is named, award records
// too; a start cut short says what did start and that a second click finishes it. An award listing read within the last 30 days is current,
// so it is not read again (the action leaves it out).
export function startedWords({ documents, listings, awardsBlocked, incomplete }: { documents: boolean; listings: number; awardsBlocked: boolean; incomplete: boolean }): string {
  const parts = [
    documents && "the grant's documents are being fetched",
    listings > 0 && `the award records of ${listings} Assistance Listing${listings === 1 ? "" : "s"} are being read`,
  ].filter((p): p is string => Boolean(p));
  const said = parts.join(" and ");
  const blocked = [
    !documents && " The documents are not fetched: the platform owner has not approved that source yet.",
    awardsBlocked && " The award records are not read: the platform owner has not approved that source yet.",
    incomplete && " The rest could not be queued: choose Research this funder again in a minute.",
  ].filter(Boolean).join("");
  return parts.length > 0
    ? `Research started${incomplete ? " in part" : ""}. ${said.charAt(0).toUpperCase()}${said.slice(1)}; this page shows them as they arrive.${blocked}`
    : `Nothing new to read: the award records are current.${blocked}`;
}

// "Research this funder" (spec §15.1): the page's primary action. Spending waits for a yes in a modal dialog (it traps focus, closes on Escape
// and hands focus back to the button); staff and owners alike read that it uses part of the month's AI allowance (the reserve figure for
// owners and admins comes with the batch reserve, Task 26). What started is said in a status line that stays on the page; when the client
// account is already at its monthly AI limit, the limit's words follow (aiLimitWords: Raise limit for owners and admins only).
export function ResearchStart({ clientId, opportunityId, role }: { clientId: number; opportunityId: number; role: "owner" | "admin" | "staff" }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { busy, error, submit } = useSubmit();
  const [done, setDone] = useState<{ text: string; limit: boolean } | null>(null);

  async function start() {
    const data = await submit(() => startFunderResearch({ clientId, opportunityId }));
    if (!data) return;
    dialog.current?.close();
    setDone({ text: startedWords(data), limit: data.limitReached });
  }

  return (
    <div className="flex min-w-0 flex-col items-end gap-2 max-sm:items-stretch">
      <Button type="button" onClick={() => { setDone(null); dialog.current?.showModal(); }}>Research this funder</Button>
      <p role="status" className="max-w-[48ch] text-sm empty:sr-only sm:text-right">{done?.text ?? ""}</p>
      {done?.limit && <AiLimitNotice words={aiLimitWords(role, null, clientId)} />}
      <dialog
        ref={dialog}
        aria-labelledby="research-start-title"
        aria-describedby="research-start-what"
        className="m-auto w-full max-w-md rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]"
      >
        <h2 id="research-start-title" className="section-title">Research this funder?</h2>
        <div id="research-start-what" className="mt-2 flex flex-col gap-2 text-sm">
          <p>We fetch this grant&apos;s official documents and the public award records of its Assistance Listings. Reading the documents uses AI.</p>
          <p className="font-medium">This will use part of this month&apos;s AI allowance. Continue?</p>
        </div>
        <div className="mt-2">
          <FormError id="research-start-error" message={error} />
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => dialog.current?.close()}>Cancel</Button>
          <Button type="button" focusableWhenDisabled disabled={busy} onClick={() => void start()}>{busy ? "Starting…" : "Start research"}</Button>
        </div>
      </dialog>
    </div>
  );
}
