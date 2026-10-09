"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { control, FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { newProposalLink, turnOffProposalLink } from "@/lib/actions/proposals";

// The proposal link, shown once right after it is made (spec §8). Only its fingerprint is stored, so it cannot be shown again. Never logged.
export function LinkOnce({ path }: { path: string }) {
  const id = useId();
  const [copied, setCopied] = useState<string | null>(null);
  const url = `${window.location.origin}${path}`; // rendered only after an action returned the path, so always in the browser

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied("Copied.");
    } catch {
      setCopied("Could not copy. Select the link and copy it.");
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm">Copy this link now. We keep only a fingerprint of this link. If you lose it, make a new one; the old one stops working.</p>
      <label htmlFor={id} className="text-sm font-medium">Proposal link</label>
      <div className="flex flex-wrap items-center gap-3">
        <input id={id} readOnly value={url} onFocus={(event) => event.currentTarget.select()} className={`h-9 min-w-0 flex-1 basis-80 ${control}`} />
        <Button type="button" variant="outline" onClick={copy}>Copy link</Button>
      </div>
      <p role="status" className="text-sm">{copied}</p>
    </div>
  );
}

// "New link" and "Turn off link" on the deal page, for a proposal that has been sent. `active`: its link exists and is on.
export function ProposalLinkButtons({ proposalId, active }: { proposalId: number; active: boolean }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [path, setPath] = useState<string | null>(null);
  const [done, setDone] = useState("");
  const newLink = useRef<HTMLButtonElement>(null);

  async function onNewLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPath(null);
    setDone("");
    const made = await submit(() => newProposalLink({ id: proposalId }));
    if (!made) return;
    setPath(made.link);
    setDone("New link made. Copy it below.");
    router.refresh();
  }

  async function onTurnOff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPath(null); // a link shown a moment ago is now off too
    setDone("");
    if (!(await submit(() => turnOffProposalLink({ id: proposalId })))) return;
    // "Turn off link" goes away, so focus moves to "New link", enabled again once this update is on screen.
    flushSync(() => setDone("Link turned off."));
    newLink.current?.focus();
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-3">
        <form method="post" onSubmit={onNewLink}>
          <Button ref={newLink} type="submit" variant="outline" disabled={busy}>New link</Button>
        </form>
        {active && (
          <form method="post" onSubmit={onTurnOff}>
            <Button type="submit" variant="outline" disabled={busy}>Turn off link</Button>
          </form>
        )}
      </div>
      <p className="meta">A new link stops the old one from working.</p>
      <p role="status" className="text-sm">{done}</p>
      <FormError id="proposal-link-error" message={error} />
      {path && <LinkOnce path={path} />}
    </div>
  );
}
