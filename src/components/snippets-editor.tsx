"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useId, useState } from "react";
import { FormError, SelectField, TextAreaField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { deleteSnippet, saveSnippet } from "@/lib/actions/snippets";
import type { Snippet } from "@/lib/conversations/inbox";

// Settings, Saved replies (Task R4a-2; GHL-PARITY E11): the short replies a person inserts by typing "/" in the Conversations composer, by
// folder, each for texts and email or one of them. Add, edit in place and delete (a second press confirms). Owners, admins and staff alike.
const CHANNEL_WORDS: Record<Snippet["channel"], string> = { any: "Texts and email", sms: "Texts only", email: "Email only" };

function SnippetForm({ clientId, snippet, folders, onDone }: { clientId: number; snippet: Snippet | null; folders: string[]; onDone: (words: string) => void }) {
  const router = useRouter();
  const id = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const field = (name: string) => String(data.get(`${id}-${name}`) ?? "");
    const saved = await submit(() =>
      saveSnippet({
        client_id: clientId,
        id: snippet?.id ?? null,
        name: field("name"),
        folder: field("folder"),
        channel: field("channel") as Snippet["channel"],
        body: field("body"),
      }),
    );
    if (!saved) return;
    if (!snippet) form.reset();
    router.refresh();
    onDone(snippet ? `Saved ${field("name").trim()}.` : `Added ${field("name").trim()}.`);
  }

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate aria-label={snippet ? `Edit ${snippet.name}` : "Add a saved reply"} className="flex max-w-2xl flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Name (required)" id={`${id}-name`} autoComplete="off" maxLength={80} defaultValue={snippet?.name} error={fieldErrors.name} />
        <TextField label="Folder" id={`${id}-folder`} autoComplete="off" maxLength={60} list={`${id}-folders`} defaultValue={snippet?.folder ?? ""} hint="Optional. Replies in a folder are listed together." error={fieldErrors.folder} />
        <datalist id={`${id}-folders`}>
          {folders.map((f) => (
            <option key={f} value={f} />
          ))}
        </datalist>
      </div>
      <SelectField label="Use it for" id={`${id}-channel`} defaultValue={snippet?.channel ?? "any"} error={fieldErrors.channel}>
        {(["any", "sms", "email"] as const).map((c) => (
          <option key={c} value={c}>
            {CHANNEL_WORDS[c]}
          </option>
        ))}
      </SelectField>
      <TextAreaField
        label="Reply (required)"
        id={`${id}-body`}
        maxLength={5000}
        defaultValue={snippet?.body}
        hint="Placeholders such as {{contact.first_name}} are filled in when it sends."
        error={fieldErrors.body}
      />
      <FormError id={`${id}-error`} message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          {snippet ? "Save" : "Add saved reply"}
        </Button>
        {snippet && (
          <Button type="button" variant="ghost" onClick={() => onDone("")}>
            Close
          </Button>
        )}
      </div>
    </form>
  );
}

export function SnippetsEditor({ clientId, snippets }: { clientId: number; snippets: Snippet[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const { busy, error, submit } = useSubmit();
  const folders = [...new Set(snippets.map((s) => s.folder).filter((f): f is string => !!f))].sort();
  const groups = [...folders.map((f) => [f, snippets.filter((s) => s.folder === f)] as const), ["No folder", snippets.filter((s) => !s.folder)] as const].filter(([, list]) => list.length > 0);

  async function remove(snippet: Snippet) {
    if (confirm !== snippet.id) return setConfirm(snippet.id);
    setConfirm(null);
    let deleted = false;
    await submit(async () => {
      const result = await deleteSnippet({ client_id: clientId, id: snippet.id });
      deleted = result.ok;
      return result;
    });
    if (!deleted) return;
    setAnnouncement(`Deleted ${snippet.name}.`);
    document.getElementById("snippets-heading")?.focus(); // the button that was pressed is gone
    router.refresh();
  }
  const done = (words: string) => {
    setEditing(null);
    setAnnouncement(words);
  };

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <section aria-labelledby="snippets-heading" className="card flex min-w-0 flex-col gap-3 p-5">
        <h2 id="snippets-heading" tabIndex={-1} className="section-title rounded-sm">
          Saved replies
        </h2>
        <p className="text-sm text-muted-foreground">Type / in a conversation&apos;s message box to insert one. You can change the words before you send.</p>
        <p role="status" className="sr-only">
          {announcement}
        </p>
        <FormError id="snippets-error" message={error} />
        {snippets.length === 0 ? (
          <p className="meta">No saved replies yet.</p>
        ) : (
          groups.map(([folder, list]) => (
            <div key={folder} className="flex flex-col gap-2">
              <h3 className="text-xs font-semibold text-muted-foreground">{folder}</h3>
              <ul aria-label={folder} className="flex flex-col divide-y rounded-md border">
                {list.map((s) => (
                  <li key={s.id} className="flex flex-col gap-2 p-3">
                    {editing === s.id ? (
                      <SnippetForm clientId={clientId} snippet={s} folders={folders} onDone={done} />
                    ) : (
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="font-medium [overflow-wrap:anywhere]">{s.name}</span>
                          <span className="meta">{CHANNEL_WORDS[s.channel]}</span>
                          <span className="text-sm whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{s.body}</span>
                        </div>
                        <div className="flex gap-1">
                          <Button type="button" variant="ghost" size="sm" aria-label={`Edit ${s.name}`} onClick={() => setEditing(s.id)}>
                            Edit
                          </Button>
                          <Button type="button" variant={confirm === s.id ? "destructive" : "ghost"} size="sm" disabled={busy} aria-label={confirm === s.id ? `Delete ${s.name}: press again to confirm` : `Delete ${s.name}`} onClick={() => remove(s)}>
                            {confirm === s.id ? "Delete?" : "Delete"}
                          </Button>
                        </div>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </section>
      <section aria-labelledby="snippet-add-heading" className="card flex min-w-0 flex-col gap-3 p-5">
        <h2 id="snippet-add-heading" className="section-title">
          Add a saved reply
        </h2>
        <SnippetForm clientId={clientId} snippet={null} folders={folders} onDone={(words) => setAnnouncement(words)} />
      </section>
    </div>
  );
}
