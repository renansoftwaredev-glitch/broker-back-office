"use client";

import { useRef, useState } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { refreshAnalysis, startFunderResearch } from "@/lib/actions/grant-research";
import { AiLimitNotice, aiLimitWords, spendWords } from "./ai-limit-notice";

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

// "Research this funder" (spec §15.1), or, with `refresh`, "Refresh analysis" (spec §8.3.5). Spending waits for a yes in a modal dialog (it
// traps focus, closes on Escape and hands focus back to the button): owners and admins read the most it may cost (`reserveCents`, Task 26
// carry 6), staff that it uses part of the month's AI allowance (spendWords). `primary`: the page's one primary action in this state (outline
// otherwise). What started is said in a status line that stays on the page; when the client account is already at its monthly AI limit, the
// limit's words follow (aiLimitWords: Raise limit for owners and admins only).
export function ResearchStart({ clientId, opportunityId, role, reserveCents, primary = true, refresh = false }: {
  clientId: number;
  opportunityId: number;
  role: "owner" | "admin" | "staff";
  reserveCents: number | null;
  primary?: boolean;
  refresh?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { busy, error, submit } = useSubmit();
  const [done, setDone] = useState<{ text: string; limit: boolean } | null>(null);
  const name = refresh ? "Refresh analysis" : "Research this funder";
  const key = refresh ? "refresh-analysis" : "research-start";

  async function start() {
    if (refresh) {
      if (!(await submit(() => refreshAnalysis({ clientId, opportunityId })))) return;
      dialog.current?.close();
      return setDone({ text: "Refresh started. The new version shows here once it is built, and it needs a review and approval.", limit: false });
    }
    const data = await submit(() => startFunderResearch({ clientId, opportunityId }));
    if (!data) return;
    dialog.current?.close();
    setDone({ text: startedWords(data), limit: data.limitReached });
  }

  return (
    <div className="flex min-w-0 flex-col items-end gap-2 max-sm:items-stretch">
      <Button type="button" variant={primary ? "default" : "outline"} onClick={() => { setDone(null); dialog.current?.showModal(); }}>{name}</Button>
      <p role="status" className="max-w-[48ch] text-sm empty:sr-only sm:text-right">{done?.text ?? ""}</p>
      {done?.limit && <AiLimitNotice words={aiLimitWords(role, null, clientId)} />}
      <dialog
        ref={dialog}
        aria-labelledby={`${key}-title`}
        aria-describedby={`${key}-what`}
        className="m-auto w-full max-w-md rounded-lg border bg-popover p-6 text-popover-foreground shadow-md backdrop:bg-[oklch(0.205_0.035_263/0.5)]"
      >
        <h2 id={`${key}-title`} className="section-title">{refresh ? "Refresh the analysis?" : "Research this funder?"}</h2>
        <div id={`${key}-what`} className="mt-2 flex flex-col gap-2 text-sm">
          <p>
            {refresh
              ? "We compute the award patterns again over every award record linked now, and write the analysis again. The new version needs a review and approval."
              : "We fetch this grant's official documents and the public award records of its Assistance Listings. Reading the documents uses AI, a batch of sections at a time."}
          </p>
          <p className="font-medium">{spendWords(role, reserveCents, refresh)}</p>
        </div>
        <div className="mt-2">
          <FormError id={`${key}-error`} message={error} />
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => dialog.current?.close()}>Cancel</Button>
          <Button type="button" focusableWhenDisabled disabled={busy} onClick={() => void start()}>{busy ? "Starting…" : refresh ? "Refresh" : "Start research"}</Button>
        </div>
      </dialog>
    </div>
  );
}
