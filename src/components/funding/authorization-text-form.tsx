"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { publishAuthorizationText } from "@/lib/actions/authorizations";
import { AUTH_KIND_LABELS, AUTH_KINDS, type AuthKind } from "@/lib/funding/authorizations";

export type LatestText = { version: number; title: string; body: string };

// Owners publish the next version of one kind. Choosing a kind fills the title and the text with its latest version, so a new version
// starts from the words already published. Each input's id is its name in the action's input, so a field error lands under it.
export function AuthorizationTextForm({ clientId, latest }: { clientId: number; latest: Partial<Record<AuthKind, LatestText>> }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [kind, setKind] = useState<AuthKind>(AUTH_KINDS[0]);
  const [published, setPublished] = useState("");
  const current = latest[kind];

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "");
    setPublished("");
    const result = await submit(() =>
      publishAuthorizationText({ client_id: clientId, kind, title: text("title"), body: text("body"), counsel_reviewed_on: text("counsel_reviewed_on") }),
    );
    if (!result) return;
    setPublished(`Published version ${result.version} of ${AUTH_KIND_LABELS[kind]}.`);
    router.refresh();
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate aria-labelledby="publish-text-title" className="card flex max-w-2xl flex-col gap-4 p-5">
      <h2 id="publish-text-title" className="section-title">Publish a new version</h2>
      <SelectField
        label="Authorization"
        id="kind"
        value={kind}
        error={fieldErrors.kind}
        onChange={(event) => {
          setKind(event.currentTarget.value as AuthKind);
          setPublished("");
        }}
      >
        {AUTH_KINDS.map((value) => (
          <option key={value} value={value}>{AUTH_KIND_LABELS[value]}</option>
        ))}
      </SelectField>
      {/* keyed by kind: another kind starts again from its own latest version */}
      <div key={kind} className="flex flex-col gap-4">
        <TextField label="Title" id="title" autoComplete="off" defaultValue={current?.title ?? ""} error={fieldErrors.title} />
        <TextAreaField
          label="Text"
          id="body"
          rows={12}
          defaultValue={current?.body ?? ""}
          error={fieldErrors.body}
          hint="The client sees these words exactly. No promise of approval or results, and no names of the tools behind the service."
        />
        <TextField label="Counsel reviewed on (optional)" id="counsel_reviewed_on" type="date" error={fieldErrors.counsel_reviewed_on} hint="Leave it blank if counsel has not reviewed this version." />
      </div>
      <FormError id="publish-text-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={busy}>Publish version {(current?.version ?? 0) + 1}</Button>
        <p role="status" className="text-sm">{published}</p>
      </div>
    </form>
  );
}
