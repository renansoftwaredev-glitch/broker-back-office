"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useId, useState } from "react";
import { FormError, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { saveNumberCalls } from "@/lib/actions/connections";
import { CALLS_WARNING, callsSentence, FORWARD_MAX, type NumberCalls } from "@/lib/connectors/twilio/spec";

// One number's call settings on the Twilio card (engine Task 83), in one form with one Save: "Take calls here", up to 3 numbers that ring
// at once, the ring time and the voicemail greeting (empty: the usual one, which names the business). Owners and admins change them; every
// other member reads them in one sentence. Before the first switch-on the form says what taking calls here does. Nothing here promises
// that the caller's number shows on a forward phone (EN145). Task 93: "Record calls" (off by default) and what callers hear first. Task R4b-3
// fix round 1 (EN325, EN326): "Write out recorded calls and voicemails" (on by default; off for a hipaa client's new number) and its cost.

export function NumberCallSettings({ clientId, number, business, hipaa = false, admin }: { clientId: number; number: NumberCalls; business: string; hipaa?: boolean; admin: boolean }) {
  if (!admin) return <p className="text-sm">{callsSentence(number)}</p>;
  return <CallsForm clientId={clientId} number={number} business={business} hipaa={hipaa} />;
}

function CallsForm({ clientId, number, business, hipaa }: { clientId: number; number: NumberCalls; business: string; hipaa: boolean }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const errorId = useId();
  const id = (name: string) => `calls_${number.id}_${name}`;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    const form = new FormData(event.currentTarget);
    const voiceOn = form.get(id("on")) === "on";
    const ring = String(form.get(id("ring")) ?? "").trim();
    const done = await submit(() =>
      saveNumberCalls({
        client_id: clientId,
        phone_number_id: number.id,
        voice_on: voiceOn,
        forward_to: Array.from({ length: FORWARD_MAX }, (_, i) => String(form.get(id(`forward_${i}`)) ?? "")),
        ring_seconds: /^\d{1,3}$/.test(ring) ? Number(ring) : Number.NaN,
        voicemail_greeting: String(form.get(id("greeting")) ?? ""),
        record_calls: form.get(id("record")) === "on",
        record_notice: String(form.get(id("notice")) ?? ""),
        transcribe_calls: form.get(id("transcribe")) === "on",
      }),
    );
    if (!done) return;
    setStatus(done.voice_on ? `Saved. Calls to ${number.e164} come to Trifecta now.` : `Saved. Calls to ${number.e164} are not taken here.`);
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend className="text-sm font-medium">Calls to {number.e164}</legend>
        {!number.voice_on && <p className="meta">{CALLS_WARNING}</p>}
        <label className="flex min-h-6 items-center gap-2 text-sm">
          <input type="checkbox" name={id("on")} defaultChecked={number.voice_on} className="size-4" aria-describedby={fieldErrors.voice_on ? errorId : undefined} />
          Take calls here
        </label>
        <p className="meta">
          Up to {FORWARD_MAX} numbers, with + and the country code. They all ring at once and the first to answer takes the call. If a phone&apos;s own
          voicemail answers first, the call counts as answered. Leave them empty to send every call to voicemail.
        </p>
        {Array.from({ length: FORWARD_MAX }, (_, i) => (
          <TextField
            key={i}
            label={`Forward to, number ${i + 1}`}
            id={id(`forward_${i}`)}
            type="tel"
            inputMode="tel"
            autoComplete="off"
            maxLength={16}
            defaultValue={number.forward_to[i] ?? ""}
            error={fieldErrors[`forward_to.${i}`] ?? (i === 0 ? fieldErrors.forward_to : undefined)}
          />
        ))}
        <TextField
          label="Ring for (seconds)"
          id={id("ring")}
          type="number"
          inputMode="numeric"
          min={10}
          max={60}
          defaultValue={number.ring_seconds}
          hint="10 to 60 seconds; Twilio adds about 5. Then the caller hears the voicemail greeting."
          error={fieldErrors.ring_seconds}
        />
        <TextAreaField
          label="Voicemail greeting"
          id={id("greeting")}
          maxLength={300}
          defaultValue={number.voicemail_greeting ?? ""}
          hint={`Empty uses: "You've reached ${business}. We can't answer right now. Please leave a message after the tone." A greeting of your own always ends with "Please leave a message after the tone."`}
          error={fieldErrors.voicemail_greeting}
        />
        <label className="flex min-h-6 items-center gap-2 text-sm">
          <input type="checkbox" name={id("record")} defaultChecked={number.record_calls} className="size-4" aria-describedby={id("record-hint")} />
          Record calls
        </label>
        <p id={id("record-hint")} className="meta">
          Off unless you turn it on. Callers hear &quot;{number.record_notice}&quot; first, then the call is recorded once someone answers. Recordings
          stay in your Twilio account and play on the contact&apos;s page, like voicemails. Writing them out is set below.
        </p>
        <TextField
          label="What callers hear first"
          id={id("notice")}
          maxLength={200}
          autoComplete="off"
          defaultValue={number.record_notice}
          hint="Said before the call rings while recording is on. It cannot be empty then."
          error={fieldErrors.record_notice}
        />
        <label className="flex min-h-6 items-center gap-2 text-sm">
          <input type="checkbox" name={id("transcribe")} defaultChecked={number.transcribe_calls} className="size-4" aria-describedby={id("transcribe-hint")} />
          Write out recorded calls and voicemails
        </label>
        <p id={id("transcribe-hint")} className="meta">
          Each recorded call and voicemail is written out on the contact&apos;s page, with a short AI summary where the plan includes AI. Twilio bills
          writing them out to your Twilio account, about $0.024 a minute.
          {hipaa && " Healthcare: turn this on only once your agreement with Twilio (a BAA) covers call transcripts."}
        </p>
        <div>
          <Button type="submit" variant="outline" disabled={busy} aria-describedby={error ? errorId : undefined}>
            {busy ? "Saving…" : "Save call settings"}
          </Button>
        </div>
        <FormError id={errorId} message={error} />
        <p role="status" className="min-h-5 text-sm">{status}</p>
      </fieldset>
    </form>
  );
}
