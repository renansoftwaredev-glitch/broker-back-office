"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useEffectEvent, useRef, useState } from "react";
import { FormError, SelectField } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { updateContact } from "@/lib/actions/contacts";
import { updateOpportunity } from "@/lib/actions/opportunities";

/** A person who can own or be assigned a record of the client (getClientTeam), named by their email. */
export type TeamOption = { userId: string; email: string };

type Props = { clientId: number; record: { contactId: number } | { dealId: number }; owner: string | null; team: TeamOption[] };

// Task 86: who owns a contact or a deal. The choices are the people who reach the client, and No owner. An owner who has since left the
// client is shown as such until someone else is chosen (saving them again would be refused).
// Task 98-2b/c: it saves when a choice is made, with no Save button; a short pause first, so arrowing through the list with the keyboard
// saves only where it stops. What was saved is said in the status line. A choice still waiting is saved at once when the list loses focus or
// the page is left, and only the newest answer is shown (98-2 review M-3). A choice is skipped only when it is the one last sent, so going
// back to the saved owner while another save is in flight is sent too, and its answer wins (re-review N-2); Next sends them in order.
const PAUSE_MS = 600;
const NONE = Symbol("nothing waiting");
export function OwnerForm({ clientId, record, owner, team }: Props) {
  const router = useRouter();
  const { formRef, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const sent = useRef<string | null | typeof NONE>(owner); // NONE after a failure: the next choice is always sent
  const waiting = useRef<string | null | typeof NONE>(NONE);
  const latest = useRef(0);

  const left = owner !== null && !team.some((m) => m.userId === owner);

  async function save(chosen: string | null) {
    waiting.current = NONE;
    if (chosen === sent.current) return;
    sent.current = chosen;
    const ticket = ++latest.current;
    const change = { client_id: clientId, owner_user_id: chosen };
    const done = await submit(() =>
      "contactId" in record ? updateContact({ ...change, id: record.contactId }) : updateOpportunity({ ...change, id: record.dealId }),
    );
    if (ticket !== latest.current) return; // a newer choice was sent: its answer is the one shown
    if (!done) {
      sent.current = NONE;
      return;
    }
    setStatus(chosen ? `Owner saved: ${team.find((m) => m.userId === chosen)?.email ?? ""}` : "Owner removed.");
    router.refresh();
  }

  const flush = () => {
    clearTimeout(timer.current);
    if (waiting.current !== NONE) void save(waiting.current);
  };
  // the page is left with a choice still waiting: save it now (the request finishes on its own)
  const leave = useEffectEvent(flush);
  useEffect(() => () => leave(), []);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); // Enter in the list saves at once
    clearTimeout(timer.current);
    void save(String(new FormData(event.currentTarget).get("owner") ?? "") || null);
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-1">
      <SelectField
        label="Owner"
        id="owner"
        defaultValue={owner ?? ""}
        error={fieldErrors.owner_user_id}
        onChange={(event) => {
          const chosen = event.target.value || null;
          setStatus("");
          clearTimeout(timer.current);
          waiting.current = chosen;
          timer.current = setTimeout(flush, PAUSE_MS);
        }}
        onBlur={flush}
      >
        <option value="">No owner</option>
        {left && <option value={owner}>Someone no longer on this client</option>}
        {team.map((m) => (
          <option key={m.userId} value={m.userId}>{m.email}</option>
        ))}
      </SelectField>
      <FormError id="owner-form-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <p role="status" className="min-h-5 text-sm">{status}</p>
    </form>
  );
}
