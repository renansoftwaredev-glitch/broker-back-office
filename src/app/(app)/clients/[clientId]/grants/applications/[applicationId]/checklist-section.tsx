"use client";

import { ClipboardList, ExternalLink } from "lucide-react";
import { type FormEvent, useId } from "react";
import { Collapsible } from "@/components/collapsible";
import { EmptyState } from "@/components/empty-state";
import { FocusedError } from "@/components/focused-error";
import { Term } from "@/components/grants/term";
import { TestDataTag } from "@/components/grants/test-data-note";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { stopEnterSubmit, useSubmit } from "@/components/use-submit";
import { acceptChecklistItem, addChecklistItem, addResearchItems, askClientForItems, attachChecklistDocument, waiveChecklistItem } from "@/lib/actions/grant-checklist";
import { PACKAGE_KINDS, type PackageStatus } from "@/lib/grants/ops/checklist";
import type { OpsStepKey, PackageKind } from "@/lib/grants/ops/contract";
import { ActionButton, Disclose, idOf, Noticed, type Option, OpsForm, text, useSay } from "./ops-form";

// Documents checklist (spec §5.3, §9.3, §9.4): what the funder asks for, in its words, each item's status, and "Ask the client", which makes
// one document link for the customer's primary contact (its address is shown once, here). Waiving is for owners and admins.

export const KIND_WORDS: Record<PackageKind, string> = {
  attachment: "Attachment", form: "Form", letter: "Letter", registration: "Registration", budget: "Budget", narrative: "Narrative", other: "Other",
};
const STATUS_WORDS: Record<PackageStatus, string> = {
  missing: "Missing", requested: "Asked for", received: "Received, not checked yet", accepted: "Accepted",
  expires_before_deadline: "Expires before the deadline", expired: "Expired", waived: "Waived",
};

export type ItemView = {
  id: number; title: string; kind: PackageKind; required: boolean; status: PackageStatus; citationUrl: string | null; quote: string | null;
  document: string | null; waivedNote: string | null; testData: boolean; fromResearch: boolean;
};
// bridge B1: a rule of the funder's approved research not yet on the checklist
export type ResearchView = { ref: number; title: string; citationUrl: string; quote: string };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const added = ({ added: n, leftOut }: { added: number; leftOut: number }) =>
  `Added ${plural(n, "item", "items")} to the checklist.` +
  (leftOut > 0 ? ` ${plural(leftOut, "item was", "items were")} left out because their words could read to the client as a promise or name a product. Add ${leftOut === 1 ? "it" : "them"} by hand in plain words.` : "");

// The funder's link, as SourceLink draws it (source-line.tsx is server-only through its imports); the server passes https addresses only
function FunderLink({ href, label }: { href: string; label: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2">
      {label}
      <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

export function ChecklistSection(p: {
  applicationId: number; primary: OpsStepKey | null; canWrite: boolean; admin: boolean; ready: number; required: number; items: ItemView[];
  documents: Option[]; contact: string | null; research: ResearchView[]; researchNote: string | null;
}) {
  const askable = p.items.filter((i) => i.status === "missing");
  return (
    <Noticed>
      {p.items.length === 0 ? (
        <EmptyState icon={ClipboardList} title="Nothing on the checklist yet">
          Add each document the funder asks for, in the funder&apos;s words.
        </EmptyState>
      ) : (
        <>
          <p className="text-sm">
            {p.ready} of {p.required} required items <Term term="ready">ready</Term>
          </p>
          <ul aria-label="Checklist items" className="flex flex-col">
            {p.items.map((i) => (
              <li key={i.id} aria-label={i.title} className="flex min-w-0 flex-col gap-1.5 border-b py-3 first:pt-0 last:border-b-0 last:pb-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium [overflow-wrap:anywhere]">{i.title}</span>
                  <StatusBadge status={STATUS_WORDS[i.status]} />
                  {i.testData && <TestDataTag />}
                </div>
                <p className="meta [overflow-wrap:anywhere]">
                  {KIND_WORDS[i.kind]} · {i.required ? "Required" : "Optional"}
                  {i.fromResearch && " · From the funder's research"}
                  {i.document && ` · ${i.document}`}
                  {i.citationUrl && (
                    <>
                      {" · "}
                      <FunderLink href={i.citationUrl} label="Where the funder asks for it" />
                    </>
                  )}
                </p>
                {i.quote && <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">&ldquo;{i.quote}&rdquo;</p>}
                {i.waivedNote && <p className="text-sm [overflow-wrap:anywhere]">Waived: {i.waivedNote}</p>}
                {p.canWrite && i.status !== "waived" && (
                  <div className="flex flex-wrap items-start gap-3">
                    {i.status === "received" && (
                      <ActionButton label="Accept" name={`Accept: ${i.title}`} run={() => acceptChecklistItem({ itemId: i.id })} done={`Accepted: ${i.title}.`} />
                    )}
                    {i.status !== "accepted" && p.documents.length > 0 && (
                      <Collapsible title="Attach a document" label={`Attach a document: ${i.title}`} flat>
                        <OpsForm
                          label={`Attach a document: ${i.title}`}
                          fields={[{ name: "grantDocumentId", label: "Customer document", kind: "select", options: p.documents, choose: "Choose a document" }]}
                          submit="Attach"
                          done={`Attached to ${i.title}. Check it fits, then accept it.`}
                          run={(v) => attachChecklistDocument({ itemId: i.id, grantDocumentId: idOf(v.grantDocumentId) ?? 0 })}
                        />
                      </Collapsible>
                    )}
                    {p.admin && i.status !== "accepted" && (
                      <Collapsible title="Waive" label={`Waive: ${i.title}`} flat>
                        <OpsForm
                          label={`Waive: ${i.title}`}
                          fields={[{ name: "note", label: "Why the funder does not need it (required)", kind: "textarea", max: 1000 }]}
                          submit="Waive the item"
                          done={`Waived: ${i.title}.`}
                          run={(v) => waiveChecklistItem({ itemId: i.id, note: text(v.note) })}
                        />
                      </Collapsible>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {p.canWrite && p.research.length > 0 && (
        <section aria-label="From the funder's research" className="flex max-w-xl flex-col gap-2 rounded-md border p-4">
          <h3 className="text-sm font-medium">From the funder&apos;s research</h3>
          <p className="meta">The funder&apos;s rules your agency approved name these documents. Add them as required items, then ask the client for them.</p>
          <ul aria-label="Documents the funder asks for" className="flex flex-col gap-2">
            {p.research.map((r) => (
              <li key={r.ref} className="flex min-w-0 flex-col gap-0.5 text-sm">
                <span className="font-medium [overflow-wrap:anywhere]">{r.title}</span>
                <span className="text-muted-foreground [overflow-wrap:anywhere]">&ldquo;{r.quote}&rdquo;</span>
                <span className="meta">
                  <FunderLink href={r.citationUrl} label="The funder's page" />
                </span>
              </li>
            ))}
          </ul>
          <ActionButton
            label={`Add ${p.research.length} to the checklist`} primary={p.primary === "build_checklist"}
            run={() => addResearchItems({ applicationId: p.applicationId })} done={added}
          />
        </section>
      )}
      {p.canWrite && p.researchNote && <p className="meta max-w-[70ch]">{p.researchNote}</p>}
      {p.canWrite && askable.length > 0 && <AskClient applicationId={p.applicationId} items={askable} contact={p.contact} />}
      {p.canWrite && (
        <Disclose open={p.primary === "build_checklist"} title="Add what the funder asks for">
          <OpsForm
            label="Add what the funder asks for"
            primary={p.primary === "build_checklist"}
            fields={[
              { name: "title", label: "What the funder asks for, in its words", kind: "text", max: 200 },
              { name: "kind", label: "Kind", kind: "select", options: PACKAGE_KINDS.map((k) => [k, KIND_WORDS[k]] as const) },
              { name: "required", label: "The funder requires it", kind: "check" },
              { name: "citationUrl", label: "Where the funder asks for it (web address, optional)", kind: "text", max: 2000 },
              { name: "citationQuote", label: "The funder's words (optional)", kind: "textarea", max: 2000 },
            ]}
            submit="Add the item"
            done="Added. It is listed above."
            run={(v) =>
              addChecklistItem({
                applicationId: p.applicationId, title: text(v.title), kind: text(v.kind) as PackageKind, required: v.required === true, citationUrl: text(v.citationUrl), citationQuote: text(v.citationQuote),
              })
            }
          />
        </Disclose>
      )}
    </Noticed>
  );
}

// "Ask the client": one link for the ticked items. Its address is shown once, in the notice.
function AskClient({ applicationId, items, contact }: { applicationId: number; items: ItemView[]; contact: string | null }) {
  const uid = useId();
  const say = useSay();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const itemIds = items.filter((i) => form.get(`${uid}${i.id}`) === "on").map((i) => i.id);
    const made = await submit(() => askClientForItems({ applicationId, itemIds }));
    if (made === null) return;
    formRef.current?.reset();
    say(`Link made for ${contact ?? "the primary contact"}. Copy it now, it is shown only once: ${window.location.origin}${made.link}`);
  }
  return (
    <form ref={formRef} method="post" noValidate aria-label="Ask the client" onSubmit={(e) => void onSubmit(e)} onKeyDown={stopEnterSubmit} className="flex max-w-xl flex-col gap-2 rounded-md border p-4">
      <fieldset className="flex flex-col gap-2" aria-describedby={fieldErrors.itemIds ? `${uid}error` : undefined}>
        <legend className="mb-1 text-sm font-medium">Ask the client for the missing items</legend>
        {items.map((i) => (
          <label key={i.id} className="flex items-start gap-2 text-sm">
            <input type="checkbox" name={`${uid}${i.id}`} className="mt-0.5 size-4" />
            <span className="[overflow-wrap:anywhere]">{i.title}</span>
          </label>
        ))}
      </fieldset>
      <p className="meta">One link for {contact ?? "the customer's primary contact"}. You send it the way you send any document link.</p>
      <FocusedError id={`${uid}error`} message={fieldErrors.itemIds ?? error} />
      <div>
        <Button type="submit" variant="outline" focusableWhenDisabled disabled={busy}>
          {busy ? "Making the link…" : "Ask the client"}
        </Button>
      </div>
    </form>
  );
}
