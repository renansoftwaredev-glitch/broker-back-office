"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useId, useRef, useState } from "react";
import { Collapsible, useCloseCollapsible } from "@/components/collapsible";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { setTagOptions } from "@/lib/actions/settings";

function AddTag({ clientId, tags }: { clientId: number; tags: string[] }) {
  const router = useRouter();
  const close = useCloseCollapsible();
  const id = useId();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const tag = String(new FormData(form).get(id) ?? "").trim();
    const saved = await submit(async () =>
      tags.includes(tag)
        ? { ok: false, error: "Check the highlighted fields.", fieldErrors: { tags: "That tag is already in the list" } }
        : setTagOptions({ client_id: clientId, tags: [...tags, tag] }),
    );
    if (!saved) return;
    form.reset();
    router.refresh();
    close();
  }

  // The action reports a blank tag under "tags.<position>", the position being the new last one.
  const message = fieldErrors.tags ?? fieldErrors[`tags.${tags.length}`];
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex max-w-xl flex-col gap-4">
      <TextField label="Tag (required)" id={id} autoComplete="off" error={message} />
      <FormError id={`${id}-error`} message={error && !message ? error : null} />
      <div>
        <Button type="submit" disabled={busy}>Add tag</Button>
      </div>
    </form>
  );
}

// The tags a client's contacts can be tagged from (the "Tags this client uses" hint on the contact forms).
// Removing a tag here stops offering it. Contacts that already carry the tag keep it. `readOnly` (staff): the list only.
export function TagsEditor({ clientId, tags, readOnly }: { clientId: number; tags: string[]; readOnly: boolean }) {
  const router = useRouter();
  const title = useRef<HTMLHeadingElement>(null);
  const [announcement, setAnnouncement] = useState("");
  const { busy, error, submit } = useSubmit();

  async function remove(tag: string) {
    setAnnouncement("");
    if (!(await submit(() => setTagOptions({ client_id: clientId, tags: tags.filter((t) => t !== tag) })))) return;
    setAnnouncement(`Removed tag ${tag}.`);
    title.current?.focus(); // the button that was pressed is gone
    router.refresh();
  }

  return (
    <section aria-labelledby="tags-heading" className="card flex min-w-0 flex-col gap-3 p-5">
      <h2 ref={title} id="tags-heading" tabIndex={-1} className="section-title rounded-sm">
        Tag options
      </h2>
      {!readOnly && (
        <p className="text-sm text-muted-foreground">
          Removing a tag from this list only stops offering it. It does not remove it from contacts that already have it.
        </p>
      )}
      <p role="status" className="sr-only">{announcement}</p>
      <FormError id="tags-error" message={error} />
      {tags.length === 0 ? (
        <p className="meta">No tags yet.</p>
      ) : (
        <ul aria-label="Tag options" className="flex flex-wrap gap-2">
          {tags.map((tag) => (
            <li key={tag} className="flex items-center gap-2 rounded-md border bg-muted py-1 pl-3 pr-1">
              <span className={readOnly ? "break-all pr-2" : "break-all"}>{tag}</span>
              {!readOnly && (
                <Button type="button" variant="outline" size="sm" disabled={busy} aria-label={`Remove tag ${tag}`} onClick={() => remove(tag)}>
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!readOnly && (
        <Collapsible flat title="Add tag">
          <AddTag clientId={clientId} tags={tags} />
        </Collapsible>
      )}
    </section>
  );
}
