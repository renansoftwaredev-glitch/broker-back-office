"use client";

import { Lock } from "lucide-react";
import { useActionState, useEffect, useRef } from "react";
import { control, FormError } from "@/components/text-field";
import { buttonVariants } from "@/components/ui/button";
import type { TinState } from "@/lib/partners/document-actions";

// The W-9's taxpayer ID (Task 94c; spec §10.3; mockup mock-partner-documents): SSN or EIN, then the 9 digits. A server action, so it works
// without JavaScript. A refused number is never shown back (the field is empty again); the choice of SSN or EIN is kept. Focus moves to
// the field to fix.

const RADIO = "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border bg-card px-4 text-sm has-[:checked]:border-primary has-[:checked]:ring-1 has-[:checked]:ring-primary has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring";

export function TinForm({ action, csrf, program }: { action: (state: TinState, form: FormData) => Promise<TinState>; csrf: string; program: string }) {
  const [state, formAction, pending] = useActionState(action, {});
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!state.error) return;
    const target = state.field === "tin_kind" ? formRef.current?.querySelector<HTMLElement>("input[name=tin_kind]") : state.field === "tin" ? document.getElementById("tin") : document.getElementById("tin-error-box");
    target?.focus();
  }, [state]);

  const kindError = state.field === "tin_kind" ? state.error : undefined;
  const tinError = state.field === "tin" ? state.error : undefined;
  return (
    <form ref={formRef} method="post" action={formAction} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="csrf" value={csrf} />
      {state.error && !state.field && (
        <div id="tin-error-box" tabIndex={-1}>
          <FormError id="tin-error-text" message={state.error} />
        </div>
      )}
      <fieldset className="flex flex-col gap-2" aria-describedby={kindError ? "tin_kind-error" : undefined}>
        <legend className="mb-1 text-sm font-medium">Which number do you file taxes under?</legend>
        <div className="flex flex-col gap-2 sm:flex-row">
          <label className={RADIO}>
            <input type="radio" name="tin_kind" value="ssn" defaultChecked={state.kind === "ssn"} className="size-4 accent-primary" />
            Social Security number (SSN)
          </label>
          <label className={RADIO}>
            <input type="radio" name="tin_kind" value="ein" defaultChecked={state.kind === "ein"} className="size-4 accent-primary" />
            Employer ID number (EIN)
          </label>
        </div>
        <FormError id="tin_kind-error" message={kindError ?? null} />
      </fieldset>
      <div className="flex max-w-xs flex-col gap-1.5">
        <label htmlFor="tin" className="text-sm font-medium">
          The number, 9 digits
        </label>
        <input
          key={JSON.stringify(state)} // a refused number is not kept
          id="tin"
          name="tin"
          inputMode="numeric"
          autoComplete="off"
          spellCheck={false}
          maxLength={11}
          aria-invalid={tinError ? true : undefined}
          aria-describedby={tinError ? "tin-error" : undefined}
          className={`h-11 w-full ${control} text-base tracking-wider tabular-nums`}
        />
        <FormError id="tin-error" message={tinError ?? null} />
      </div>
      <p className="flex items-start gap-2.5 rounded-lg bg-surface-2 px-4 py-3 text-sm text-muted-foreground">
        <Lock aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
        <span>{`Stored encrypted. It never goes into a document, an email or a message. Only people at ${program} with vault access can see it in full, and each time is recorded.`}</span>
      </p>
      <div>
        <button type="submit" disabled={pending} className={buttonVariants({ size: "lg" }) + " min-h-11 px-5 max-sm:w-full"}>
          Save taxpayer ID
        </button>
      </div>
    </form>
  );
}
