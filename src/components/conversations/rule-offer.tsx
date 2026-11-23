"use client";

import { useId, useState } from "react";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { addAiRule } from "@/lib/actions/ai-rules";
import { RULE_MAX } from "@/lib/ai/rule-words";

// Task AIO-1 Part B (B2): after a person sends a suggested reply they changed, "Save this as a rule?" with one line drafted from the edit
// (draftRule), which they can change. An owner's or admin's rule is used at once; anyone else's waits for an owner or admin to confirm it in
// Settings, AI. "Not now" closes it; nothing is saved. Fix round 1 (correctness I2): a draft of "" (a big edit, or one naming the contact)
// is an empty box with a hint, so one customer's details never become a rule by a press.
export function RuleOffer({ clientId, draft, onClose }: { clientId: number; draft: string; onClose: () => void }) {
  const id = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [done, setDone] = useState("");
  if (done) return <p role="status" className="meta">{done}</p>;

  async function save() {
    const body = String(new FormData(formRef.current!).get("rule") ?? "");
    const saved = await submit(() => addAiRule({ clientId, body, fromEdit: true }));
    if (!saved) return;
    setDone(
      saved.status === "confirmed"
        ? "Rule saved. Suggested replies, Auto-pilot and the receptionist follow it from now on."
        : "Rule saved. It waits for an owner or admin to confirm it in Settings, AI.",
    );
  }

  return (
    <form
      ref={formRef}
      aria-labelledby={`${id}-title`}
      data-slot="rule-offer"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      className="mt-2 flex flex-col gap-2 rounded-md border bg-card p-3 shadow-xs"
    >
      <p id={`${id}-title`} className="text-sm font-semibold">Save this as a rule?</p>
      <p className="meta">You changed the suggested reply. Save the change as a rule, and the AI follows it in every reply from now on.</p>
      <TextField
        id={`${id}-rule`}
        name="rule"
        label="Rule"
        defaultValue={draft}
        maxLength={RULE_MAX}
        error={fieldErrors.body ?? null}
        hint={draft ? undefined : "Write it for every customer, in your own words, with no name or detail of this one."}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={busy}>Save rule</Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onClose}>Not now</Button>
      </div>
      <FormError id={`${id}-error`} message={Object.keys(fieldErrors).length === 0 ? error : null} />
    </form>
  );
}
