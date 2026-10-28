"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useId, useState } from "react";
import { FormError, SelectField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { relabelReply } from "@/lib/actions/replies";

// Task R6d-1 (mock replies.html: the label menu beside the clock): a person's label on a reply, from the closed list (its words come from the
// page). What the label does happens at once (outreach_reply_relabel); the board then moves the reply to its group.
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
  const [saved, setSaved] = useState(false);
  const id = useId();
  const errorId = useId();
  async function save(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    if ((await submit(() => relabelReply({ client_id: clientId, message_id: messageId, label: value }))) !== null) {
      setSaved(true);
      router.refresh();
    }
  }
  return (
    <form ref={formRef} method="post" onSubmit={save} aria-label={`Label the reply from ${business}`} className="flex flex-col gap-1">
      <div className="flex flex-wrap items-end gap-2">
        <SelectField label="Label" id={`label-${id}`} value={value} onChange={(e) => setValue(e.target.value)} error={fieldErrors.label} errorId={error ? errorId : undefined}>
          {label === null && <option value="">Not labelled yet</option>}
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </SelectField>
        <Button type="submit" variant="outline" disabled={busy || value === "" || value === (label ?? "")}>{busy ? "Saving…" : "Save label"}</Button>
      </div>
      <FormError id={errorId} message={error} />
      <p role="status" className="sr-only">{saved ? "Label saved." : ""}</p>
    </form>
  );
}
