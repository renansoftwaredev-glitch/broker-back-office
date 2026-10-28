"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useId, useState } from "react";
import { FormError } from "@/components/text-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { draftReplyAnswer, sendAnswer } from "@/lib/actions/replies";
import { saveDraft } from "@/lib/actions/review";

// Task R6d-2 (lead engine spec rev 8 R6d "The yes flow"; Screen decisions 4 and 7; EN418): the drafted answer's buttons in Needs you. Edit opens
// the structured editor; Check again saves the same words so the Fact check runs again (while it could not run); Send exists only on the
// opened answer once both checks passed, and a person's Send is their approval. Sent, the board opens again with the reply in Waiting on
// them and says so (?answered=); held or refused, the reason is said here.
export function AnswerActions({ clientId, checkId, replyId, business, structure, editHref, send, checkAgain }: {
  clientId: number;
  checkId: number;
  replyId: number;
  business: string;
  structure: unknown;
  editHref: string;
  send: boolean;
  checkAgain: boolean;
}) {
  const router = useRouter();
  const { formRef, busy, error, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const errorId = useId();

  async function onSend(event: FormEvent) {
    event.preventDefault();
    setStatus("");
    // each press is its own attempt: one that went is never sent again (outreach_answer_send's once, and the gate's same-day duplicate
    // check under the contact's lock)
    const sent = await submit(() => sendAnswer({ client_id: clientId, check_id: checkId, request_id: crypto.randomUUID() }), true);
    if (sent) {
      setStatus(sent.words);
      router.replace(`?answered=${replyId}#answered`);
    }
  }
  async function again() {
    setStatus("Checking again…");
    const saved = await submit(() => saveDraft({ clientId, checkId, structure }));
    setStatus(saved ? "Checked again." : "");
    if (saved) router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSend} aria-label={`Send the answer to ${business}`} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={editHref} className={buttonVariants({ variant: "outline" })}>Edit</Link>
        {checkAgain && <Button type="button" variant="outline" disabled={busy} onClick={() => void again()}>Check again</Button>}
        {send && <Button type="submit" disabled={busy} aria-describedby={error ? errorId : undefined}>{busy ? "Sending…" : "Send"}</Button>}
      </div>
      <FormError id={errorId} message={error} />
      <p role="status" className="text-sm font-medium">{status}</p>
    </form>
  );
}

/** "Draft the answer": for a positive reply whose answer is not drafted yet (the yes flow, again). */
export function DraftAnswerButton({ clientId, messageId, business }: { clientId: number; messageId: number; business: string }) {
  const router = useRouter();
  const { formRef, busy, error, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const errorId = useId();
  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setStatus("Drafting…");
    const done = await submit(() => draftReplyAnswer({ client_id: clientId, message_id: messageId }));
    setStatus(done === null ? "" : "Answer drafted.");
    if (done !== null) router.refresh();
  }
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} aria-label={`Draft the answer to ${business}`} className="flex flex-col gap-2">
      <Button type="submit" variant="outline" className="self-start" disabled={busy} aria-describedby={error ? errorId : undefined}>{busy ? "Drafting…" : "Draft the answer"}</Button>
      <FormError id={errorId} message={error} />
      <p role="status" className="text-sm">{status}</p>
    </form>
  );
}
