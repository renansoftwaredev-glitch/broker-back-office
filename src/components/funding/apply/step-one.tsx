"use client";

import { type FormEvent, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { INTAKE_WORDS, step1Schema } from "@/lib/funding/intake";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { CARD, StepCard } from "./apply-frame";
import { AboutFields, focusFirstInvalid, issuesToErrors, Tick } from "./fields";

// Step 1, About you, on the public page (Task F1-4, funding spec §11.1, §11.4, §11.5; EN662, C417): one form with one submit and no Save and
// finish later. It is checked here by the route's own schema first, then posted to /apply/<slug>/send as a form, whose 303 the browser follows
// to "Check your email", the same page for every outcome; this page never gets a token or moves into a file. Without script the form posts
// itself (method="post": nothing typed reaches a URL). The honeypot is hidden from people and assistive tech and out of the tab order.
export function StepOne({ slug, utm }: { slug: string; utm: { utm_source: string; utm_medium: string; utm_campaign: string } }) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new URLSearchParams([...new FormData(form).entries()].filter((entry): entry is [string, string] => typeof entry[1] === "string"));
    const checked = step1Schema.safeParse(Object.fromEntries(fields));
    setFailed(null);
    if (!checked.success) {
      setErrors(issuesToErrors(checked.error.issues));
      queueMicrotask(() => focusFirstInvalid(formRef.current));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const answer = await fetch(form.action, { method: "POST", body: fields, cache: "no-store" });
      if (answer.redirected) return window.location.assign(answer.url); // Check your email (or too many tries): the page the route chose
      const body = answer.status === 400 ? ((await answer.json().catch(() => null)) as { fieldErrors?: Record<string, string> } | null) : null;
      const said = Object.fromEntries(Object.entries(body?.fieldErrors ?? {}).filter(([name]) => name in step1Schema.shape)); // only fields the form has
      if (Object.keys(said).length > 0) {
        setErrors(Object.fromEntries(Object.keys(said).map((name) => [name, LINK_COPY.fixFields])));
        queueMicrotask(() => focusFirstInvalid(formRef.current));
      } else setFailed(LINK_COPY.sendFailed); // never the route's or the network's own words
    } catch {
      setFailed(LINK_COPY.sendFailed);
    }
    setBusy(false);
  }

  return (
    <form ref={formRef} method="post" action={`/apply/${slug}/send`} onSubmit={onSubmit} noValidate aria-labelledby="apply-step-title" className={CARD}>
      <StepCard current={1} title={LINK_COPY.applyStepAbout} lead={LINK_COPY.aboutLead}>
        <AboutFields prefix="a" errors={errors} />
        <fieldset className="flex flex-col gap-1">
          <legend className="text-sm font-medium">{LINK_COPY.optionalBoxes}</legend>
          <Tick id="a-marketing" name="marketing" words={INTAKE_WORDS.marketing} />
          <Tick id="a-texts" name="texts" words={INTAKE_WORDS.texts} />
        </fieldset>
        {/* the honeypot: people never see it; a bot that fills it gets the same answer and nothing is saved (§11.5) */}
        <div aria-hidden="true" className="absolute -left-[10000px] h-px w-px overflow-hidden">
          <label htmlFor="a-trap">{LINK_COPY.trap}</label>
          <input id="a-trap" name="trap" type="text" tabIndex={-1} autoComplete="off" data-1p-ignore="true" data-lpignore="true" data-form-type="other" defaultValue="" />
        </div>
        {(["utm_source", "utm_medium", "utm_campaign"] as const).map((name) => (
          <input key={name} type="hidden" name={name} value={utm[name]} />
        ))}
        <p role="status" className="text-sm font-medium text-destructive empty:hidden">
          {failed ?? (Object.keys(errors).length > 0 ? LINK_COPY.fixFields : "")}
        </p>
        <div className="flex justify-end">
          <Button type="submit" size="lg" disabled={busy} className="max-sm:h-11 max-sm:w-full">
            {busy ? LINK_COPY.sending : LINK_COPY.continue}
          </Button>
        </div>
      </StepCard>
    </form>
  );
}
