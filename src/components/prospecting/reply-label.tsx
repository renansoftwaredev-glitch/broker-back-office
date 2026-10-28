"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useId, useState } from "react";
import { FormError, SelectField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { liftStop, relabelReply } from "@/lib/actions/replies";

// Task R6d-1 (mock replies.html: the label menu beside the clock): a person's label on a reply, from the closed list (its words come from the
// page). What the label does happens at once (outreach_reply_relabel); the board then moves the reply to its group. Fix round 1 (Ruling EN468,
// review Y14): Spam or abuse and Bounce or auto-reply ask first, saying what they do; an owner or admin lifts a block the stop words wrote.

// what the two labels a person may regret do, asked before they are saved
const ASK: Record<string, string> = {
  spam: "Mark it as spam or abuse? Its address is blocked for every account, and its mailbox is paused until a person resumes it. Choose this only for a complaint about our email.",
  auto_reply: "Mark it as a bounce or automatic answer? Its sequence goes on as if no person had replied.",
};

export function ReplyLabelForm({ clientId, messageId, label, business, options }: {
  clientId: number;
  messageId: number;
  label: string | null;
  business: string;
  options: { value: string; label: string }[];
}) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [value, setValue] = useState(label ?? "");
  const [asking, setAsking] = useState(false);
  const [saved, setSaved] = useState(false);
  const id = useId();
  const errorId = useId();
  async function save() {
    setSaved(false);
    setAsking(false);
    if ((await submit(() => relabelReply({ client_id: clientId, message_id: messageId, label: value }))) !== null) {
      setSaved(true);
      router.refresh();
    }
  }
  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (Object.hasOwn(ASK, value)) setAsking(true);
    else void save();
  }
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} aria-label={`Label the reply from ${business}`} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <SelectField label="Label" id={`label-${id}`} value={value} onChange={(e) => { setValue(e.target.value); setAsking(false); }} error={fieldErrors.label} errorId={error ? errorId : undefined}>
          {label === null && <option value="">Not labelled yet</option>}
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </SelectField>
        <Button type="submit" variant="outline" disabled={busy || asking || value === "" || value === (label ?? "")}>{busy ? "Saving…" : "Save label"}</Button>
      </div>
      {asking && (
        <div role="group" aria-label={`Confirm the label for ${business}`} className="flex max-w-md flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
          <p className="text-sm">{ASK[value]}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="destructive" disabled={busy} onClick={() => void save()}>Yes, mark it</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setAsking(false)}>Cancel</Button>
          </div>
        </div>
      )}
      <FormError id={errorId} message={error} />
      <p role="status" className="sr-only">{saved ? "Label saved." : ""}</p>
    </form>
  );
}

/** Fix round 1 (EN468 Y6 + Q2): an owner or admin lifts the block of a stop the stop words read, giving the reply what it really says. */
export function StopLiftForm({ clientId, messageId, business, options }: { clientId: number; messageId: number; business: string; options: { value: string; label: string }[] }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const id = useId();
  const errorId = useId();
  async function lift(event: FormEvent) {
    event.preventDefault();
    if ((await submit(() => liftStop({ client_id: clientId, message_id: messageId, label: value }))) !== null) router.refresh();
  }
  if (!open) return <Button type="button" variant="outline" onClick={() => setOpen(true)}>Not a stop? Lift the block</Button>;
  return (
    <form method="post" onSubmit={lift} aria-label={`Lift the stop for ${business}`} className="flex max-w-md flex-col gap-2 rounded-lg border border-warning/40 bg-warning/5 p-3">
      <p className="text-sm font-medium">Lift only if the reply was not a request to stop.</p>
      <SelectField label="What the reply says" id={`lift-${id}`} value={value} onChange={(e) => setValue(e.target.value)} errorId={error ? errorId : undefined}>
        <option value="">Choose</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </SelectField>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy || value === ""}>{busy ? "Lifting…" : "Lift the block"}</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
      </div>
      <FormError id={errorId} message={error} />
    </form>
  );
}
