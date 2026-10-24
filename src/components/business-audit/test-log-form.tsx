"use client";

import { type FormEvent, useState } from "react";
import { ScreenshotField, uploadScreenshot } from "@/components/business-audit/evidence-upload";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { followUpAuditTest, logAuditTest } from "@/lib/actions/business-audits";
import { isoToWallClock, wallClockToIso } from "@/lib/time";

// A person's test call or text (Audit Task 10; spec §5.5; plan refresh §T10 and Q6): placed by a person from an ordinary phone, never the
// app's own Call button or texting (an app call may be recorded with a spoken notice and makes a contact), and logged here as it happened.
// The findings are built on the server from what is logged.

const CALL_OUTCOMES = [["answered_live", "A person answered"], ["voicemail", "Went to voicemail"], ["rang_out", "Rang out"], ["busy", "Busy"], ["phone_menu", "A phone menu"]] as const;
const TEXT_OUTCOMES = [["waiting", "No reply yet"], ["replied", "A person replied"], ["auto_reply", "An automatic reply"], ["not_delivered", "Not delivered"], ["not_textable", "The number does not take texts"]] as const;

export function TestLogForm({ clientId, auditId, channel, zone, phones, question }: {
  clientId: number;
  auditId: number;
  channel: "call" | "text";
  zone: string;
  phones: string[];
  question: string | null;
}) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [saved, setSaved] = useState("");
  const [outcome, setOutcome] = useState(channel === "call" ? "rang_out" : "waiting");
  const prefix = `${channel}-test`;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(`${prefix}-${name}`) ?? "").trim();
    setSaved("");
    const shot = await uploadScreenshot(clientId, auditId, data.get(`${prefix}-screenshot`) as File | null);
    if ("error" in shot) {
      await submit(async () => ({ ok: false, error: shot.error, fieldErrors: { storagePath: shot.error } }));
      return;
    }
    const hours = text("outside");
    const done = await submit(() =>
      logAuditTest({
        clientId, auditId, channel,
        toNumber: text("number"),
        placedAt: wallClockToIso(text("at"), zone) ?? "",
        outsideHours: channel === "call" ? (hours === "yes" ? true : hours === "no" ? false : null) : null,
        outcome: outcome as (typeof CALL_OUTCOMES)[number][0],
        answerSeconds: channel === "call" && outcome === "answered_live" && text("seconds") ? Number(text("seconds")) : null,
        replyAt: channel === "text" && (outcome === "replied" || outcome === "auto_reply") && text("reply") ? wallClockToIso(text("reply"), zone) : null,
        note: text("note"),
        storagePath: shot.path,
      }),
    );
    if (done) {
      form.reset();
      setOutcome(channel === "call" ? "rang_out" : "waiting");
      setSaved(channel === "call" ? "The test call is logged." : "The test text is logged.");
    }
  }

  const field = (name: string, key = name) => ({ id: `${prefix}-${name}`, error: fieldErrors[key] ?? null });
  const now = isoToWallClock(new Date().toISOString(), zone);
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex min-w-0 flex-col gap-3">
      <div className="rounded-md bg-muted px-3 py-2 text-sm">
        <p className="font-medium">{channel === "call" ? "Call from an ordinary phone, not the app's Call button." : "Text from an ordinary phone, not the app."}</p>
        <p>Give your real first name. Leave no voicemail, book nothing, and do not record the {channel}.</p>
        {question && <p>{`If a person answers, ask: "${question}"`}</p>}
      </div>
      <TextField label={channel === "call" ? "Number called" : "Number texted"} inputMode="tel" autoComplete="off" defaultValue={phones[0] ?? ""}
        hint={phones.length > 0 ? "The site's own number. Change it if the site lists another main line." : "The business's main line, from its site or listing"} {...field("number", "toNumber")} />
      <TextField label={channel === "call" ? "When you called" : "When you texted"} type="datetime-local" defaultValue={now} max={now} hint={`In the account's time zone (${zone})`} {...field("at", "placedAt")} />
      {channel === "call" && (
        <SelectField label="Outside the business's hours?" defaultValue="" hint="Check the hours the business itself lists" {...field("outside", "outsideHours")}>
          <option value="">Not sure</option>
          <option value="no">No, during its hours</option>
          <option value="yes">Yes, after hours</option>
        </SelectField>
      )}
      <SelectField label="What happened" value={outcome} onChange={(e) => setOutcome(e.target.value)} {...field("outcome")}>
        {(channel === "call" ? CALL_OUTCOMES : TEXT_OUTCOMES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </SelectField>
      {channel === "call" && outcome === "answered_live" && (
        <TextField label="Seconds until a person answered" inputMode="numeric" autoComplete="off" {...field("seconds", "answerSeconds")} />
      )}
      {channel === "text" && (outcome === "replied" || outcome === "auto_reply") && (
        <TextField label="When the first reply came" type="datetime-local" max={now} {...field("reply", "replyAt")} />
      )}
      <TextAreaField label="Note (optional)" maxLength={300} {...field("note")} />
      <ScreenshotField id={`${prefix}-screenshot`} />
      <FormError id={`${prefix}-error`} message={error} />
      <p role="status" className="text-sm text-success empty:hidden">{saved}</p>
      <div><Button type="submit" disabled={busy}>{channel === "call" ? "Log the test call" : "Log the test text"}</Button></div>
    </form>
  );
}

/** A missed call or an unanswered text: when they answered, or that no one has yet (now). */
export function TestFollowUp({ clientId, auditId, testId, zone, channel }: { clientId: number; auditId: number; testId: number; zone: string; channel: "call" | "text" }) {
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const id = `follow-${testId}`;
  async function save(answered: boolean) {
    const at = String(new FormData(formRef.current ?? undefined).get(id) ?? "");
    await submit(() => followUpAuditTest(answered
      ? { clientId, auditId, testId, replyAt: wallClockToIso(at, zone) ?? "" }
      : { clientId, auditId, testId, checkedUntil: new Date().toISOString() }));
  }
  const now = isoToWallClock(new Date().toISOString(), zone);
  return (
    <form ref={formRef} method="post" onSubmit={(e) => { e.preventDefault(); void save(true); }} noValidate className="flex flex-wrap items-end gap-2">
      <div className="min-w-48">
        <TextField id={id} label={channel === "call" ? "They called back at" : "They replied at"} type="datetime-local" max={now} error={fieldErrors.replyAt ?? null} />
      </div>
      <Button type="submit" variant="outline" size="sm" disabled={busy}>Save</Button>
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void save(false)}>{channel === "call" ? "No call back yet" : "No reply yet"}</Button>
      <FormError id={`${id}-error`} message={error && !fieldErrors.replyAt ? error : null} />
    </form>
  );
}
