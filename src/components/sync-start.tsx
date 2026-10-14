"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useId } from "react";
import { useCloseCollapsible } from "@/components/collapsible";
import { FormError, SelectField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { startSyncJob } from "@/lib/actions/ghl";

// What GHL is known to do to exported data (spec section 7). Shown before the export is started.
const EXPORT_ISSUES = [
  "GoHighLevel may drop a contact's gender and additional emails.",
  "A deal that was moved to another contact here stays on the old contact in GoHighLevel.",
  "Contacts that share an email or phone are not exported until they are merged.",
];

// Queues an export or an import. The notes differ, so each direction has its own form; the worker picks the job up within a minute.
export function StartSyncForm({ clientId, direction }: { clientId: number; direction: "export" | "import" }) {
  const router = useRouter();
  const close = useCloseCollapsible();
  const uid = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const exporting = direction === "export";

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const mode = String(new FormData(event.currentTarget).get(`${uid}-mode`) ?? "");
    const started = await submit(() => startSyncJob(clientId, direction, mode as "contacts_only" | "full"));
    if (!started) return;
    router.refresh();
    close();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex max-w-xl flex-col gap-4">
      {exporting ? (
        <div className="text-sm">
          <p>Sends this client&apos;s custom fields, contacts and, in a full export, pipelines, deals, tasks and notes to GoHighLevel. Known GoHighLevel issues:</p>
          <ul className="mt-2 list-disc pl-5">
            {EXPORT_ISSUES.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-sm">
          Brings GoHighLevel&apos;s custom fields, contacts and, in a full import, pipelines, deals, tasks and notes into this client. Conversation history and
          workflows cannot be imported from GoHighLevel.
        </p>
      )}
      <SelectField label="What to include" id={`${uid}-mode`} defaultValue="contacts_only" error={fieldErrors.mode}>
        <option value="contacts_only">Contacts only</option>
        <option value="full">Full</option>
      </SelectField>
      <FormError id={`${uid}-error`} message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <div>
        <Button type="submit" disabled={busy}>{exporting ? "Start export" : "Start import"}</Button>
      </div>
    </form>
  );
}
