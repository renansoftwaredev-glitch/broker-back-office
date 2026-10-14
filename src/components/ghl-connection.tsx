"use client";

import { CircleCheck, CircleDot, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useId, useState } from "react";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { saveGhlConnection } from "@/lib/actions/ghl";

// The same pill as StatusBadge (an icon and a word on a token fill), with this screen's own three words.
const BADGE = {
  connected: { text: "Connected", Icon: CircleCheck, className: "bg-success-soft text-success" },
  invalid: { text: "Invalid", Icon: TriangleAlert, className: "bg-destructive-soft text-destructive" },
  none: { text: "Not connected", Icon: CircleDot, className: "bg-secondary text-secondary-foreground" },
} as const;

// The client's GHL connection: its status, and the form that checks a token with GHL and saves it.
// The token is never shown again once saved (the page does not even read it), so every save and every test needs it typed.
// `readOnly` (staff): the status and the location ID as text, with no form.
export function GhlConnection({
  clientId, locationId, status, checkedAt, readOnly,
}: {
  clientId: number;
  locationId: string;
  status: "connected" | "invalid" | null;
  /** When the connection was last checked, already formatted. */
  checkedAt: string | null;
  readOnly: boolean;
}) {
  const router = useRouter();
  const uid = useId();
  const [location, token] = [`${uid}-location`, `${uid}-token`];
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [notice, setNotice] = useState<string | null>(null);
  const [warnedLocation, setWarnedLocation] = useState<string | null>(null);
  const badge = BADGE[status ?? "none"];

  // Save and Test connection do the same thing: the only way to check a token is to send it to GHL, and a token that works is kept.
  async function connect(form: HTMLFormElement, testing: boolean) {
    setNotice(null);
    const data = new FormData(form);
    if (testing && !String(data.get(token) ?? "").trim()) {
      setNotice("Enter the token to test the connection. The saved token is never shown or read back, so a test needs it typed again.");
      return;
    }
    // A different location clears the client's GHL mapping when saved (ruling 47), so the first click only warns.
    const newLocation = String(data.get(location) ?? "").trim();
    if (locationId && newLocation && newLocation !== locationId && warnedLocation !== newLocation) {
      setWarnedLocation(newLocation);
      setNotice(
        `Changing the location starts the sync from scratch: what was matched with the old GoHighLevel sub-account is forgotten here, and nothing in GoHighLevel is deleted. Select ${testing ? "Test connection" : "Save connection"} again to change it.`,
      );
      return;
    }
    const saved = await submit(() => saveGhlConnection(clientId, { locationId: String(data.get(location) ?? ""), token: String(data.get(token) ?? "") }));
    if (!saved) return;
    (form.elements.namedItem(token) as HTMLInputElement).value = ""; // the token does not stay in the page
    setNotice(`Connected to ${saved.locationName}. The token is saved.`);
    router.refresh();
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void connect(event.currentTarget, false);
  }

  return (
    <section aria-labelledby="ghl-heading" className="card flex max-w-xl flex-col gap-4 p-5">
      <h2 id="ghl-heading" className="section-title">GoHighLevel connection</h2>
      <p>
        Status:{" "}
        <span className={`inline-flex h-6 items-center gap-1 rounded-full px-2 align-middle text-xs font-medium whitespace-nowrap ${badge.className}`}>
          <badge.Icon aria-hidden="true" className="size-3.5 shrink-0" />
          {badge.text}
        </span>
        {checkedAt && <span className="ml-2 text-sm text-muted-foreground">Last checked {checkedAt}</span>}
      </p>
      {readOnly && locationId && <p>Location ID: <span className="break-all">{locationId}</span></p>}
      {status === "invalid" && (
        <p className="text-sm">
          GoHighLevel rejected the saved token, so syncing stopped.{" "}
          {readOnly ? "An owner or admin needs to enter a new token." : "Enter a new token to connect again, then start a new sync."}
        </p>
      )}
      {!readOnly && (
        <>
          <p className="text-sm text-muted-foreground">
            Paste a Private Integration Token for this client&apos;s GoHighLevel sub-account. It is stored encrypted and is never shown again, so to change the
            location ID, enter the token again. Changing the location starts the sync from scratch, and a location can belong to one client only.
          </p>
          <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
            <TextField label="Location ID (required)" id={location} autoComplete="off" defaultValue={locationId} error={fieldErrors.locationId} />
            <TextField label="Private integration token (required)" id={token} type="password" autoComplete="off" spellCheck={false} error={fieldErrors.token} />
            <FormError id={`${uid}-error`} message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
            <p role="status" className="text-sm">{notice}</p>
            <div className="flex gap-2">
              <Button type="submit" disabled={busy}>Save connection</Button>
              <Button type="button" variant="outline" disabled={busy} onClick={(event) => void connect(event.currentTarget.form!, true)}>
                Test connection
              </Button>
            </div>
          </form>
        </>
      )}
    </section>
  );
}
