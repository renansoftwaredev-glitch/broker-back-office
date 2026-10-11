"use client";

import { type FormEvent, useEffect, useRef, useState, useTransition } from "react";
import { FilterRows } from "@/components/step-card";
import { FormError, SelectField, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { type BulkBatch, type BulkPreview, type BulkSelection, previewBulkAdd, startBulkAdd } from "@/lib/actions/workflows";
import { formatCount } from "@/lib/format";
import type { SegmentFilter } from "@/lib/segments/schema";

// The builder's "Add contacts" (engine Task 77; GoHighLevel's bulk add to a workflow): who (a saved list, or everyone who matches contact
// conditions), the preview in words before anything starts, when (now, or at a set time in the client's zone), and whether to spread them
// out in batches. Owners and admins start it; staff see the preview only. The selection goes to the server in the request body, never in
// an address. Start is disabled while the request runs, so a double click makes one bulk add; a refused Start keeps focus on Start.

const OFFLINE = "Could not reach the server. Check your connection and try again.";
const EVERYONE = "everyone";
const UNITS = ["minutes", "hours", "days"] as const;
const HOLD_MS = 400; // the preview waits this long after the last change (a typed value changes the filter on every key)

const many = (n: number, one: string, more: string) => `${formatCount(n)} ${n === 1 ? one : more}`;

/** The preview in one paragraph: "312 contacts. 40 are already in this workflow and will be skipped. 25 have not agreed to marketing
 *  texts: their texts will not be sent." */
export function previewSentence(p: BulkPreview): string {
  if (p.total === 0) return "No contacts match.";
  const parts = [`${many(p.total, "contact", "contacts")}.`];
  if (p.total > 10_000) parts.push("Pick 10,000 contacts or fewer.");
  if (p.already_in) parts.push(`${formatCount(p.already_in)} ${p.already_in === 1 ? "is" : "are"} already in this workflow and will be skipped.`);
  if (p.no_marketing_sms) parts.push(`${formatCount(p.no_marketing_sms)} ${p.no_marketing_sms === 1 ? "has" : "have"} not agreed to marketing texts: their texts will not be sent.`);
  if (p.no_marketing_email) {
    parts.push(`${formatCount(p.no_marketing_email)} ${p.no_marketing_email === 1 ? "has" : "have"} not agreed to marketing emails: their marketing emails will not be sent.`);
  }
  return parts.join(" ");
}

// "Adding 5 contacts: 2 now, then 2 every 1 day."
function startedSentence(total: number, now: boolean, batch: BulkBatch | null): string {
  const when = now ? "now" : "at the time set";
  if (!batch || total <= batch.size) return `Adding ${many(total, "contact", "contacts")} ${when}.`;
  const unit = batch.every === 1 ? batch.unit.slice(0, -1) : batch.unit;
  return `Adding ${many(total, "contact", "contacts")}: ${formatCount(batch.size)} ${when}, then ${formatCount(batch.size)} every ${batch.every} ${unit}.`;
}

export function BulkAdd({
  workflowId, lists, startable, canManage, zone,
}: { workflowId: number; lists: { id: number; name: string }[]; startable: boolean; canManage: boolean; zone: string }) {
  const [who, setWho] = useState(""); // nothing is counted until the owner picks who
  const [filter, setFilter] = useState<SegmentFilter | undefined>(undefined);
  const [preview, setPreview] = useState("");
  const [now, setNow] = useState(true);
  const [at, setAt] = useState("");
  const [spread, setSpread] = useState(false);
  const [size, setSize] = useState("50");
  const [every, setEvery] = useState("1");
  const [unit, setUnit] = useState<BulkBatch["unit"]>("days");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState("");
  const [pending, startTransition] = useTransition();
  const startRef = useRef<HTMLButtonElement>(null);

  const selection: BulkSelection | null = who === "" ? null : who === EVERYONE ? { filter: filter ?? { all: [] } } : { segment_id: Number(who) };
  const selectionKey = JSON.stringify(selection);

  // the preview follows the selection
  useEffect(() => {
    if (!startable || selectionKey === "null") return;
    let current = true;
    const timer = setTimeout(async () => {
      const result = await previewBulkAdd({ workflow_id: workflowId, selection: JSON.parse(selectionKey) as BulkSelection }).catch(() => ({ ok: false as const, error: OFFLINE }));
      if (!current) return;
      setPreview(result.ok ? previewSentence(result.data) : "fieldErrors" in result && result.fieldErrors ? "Finish the conditions to see who they hold." : result.error);
    }, HOLD_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [selectionKey, workflowId, startable]);

  // a refused Start: the button is enabled again once the request ends, and focus goes back to it
  useEffect(() => {
    if (error && !pending) startRef.current?.focus();
  }, [error, pending]);

  function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (!selection) return setError("Choose who to add.");
    const batch = spread ? { size: Number(size), every: Number(every), unit } : null;
    setError(null);
    setFieldErrors({});
    setDone("");
    startTransition(async () => {
      const result = await startBulkAdd({ workflow_id: workflowId, selection, at: now ? null : at, batch }).catch(() => ({ ok: false as const, error: OFFLINE }));
      if (!result.ok) {
        setFieldErrors(("fieldErrors" in result && result.fieldErrors) || {});
        setError(result.error);
        return;
      }
      setDone(`${startedSentence(result.data.total, now, batch)} The run log shows how far it has got.`);
    });
  }

  return (
    <section aria-labelledby="bulk-title" className="card flex min-w-0 flex-col gap-4 p-5">
      <h2 id="bulk-title" className="section-title">Add contacts</h2>
      {!startable ? (
        <p>Add the &apos;Started from a contact&apos; trigger and turn the workflow on first.</p>
      ) : (
        <form method="post" aria-labelledby="bulk-title" noValidate onSubmit={start} className="flex min-w-0 flex-col gap-4">
          <p className="meta">
            Start this workflow for a saved list or for everyone who matches, now, at a set time or a few at a time. Every message still checks
            consent and quiet hours when it is sent.
          </p>
          <div className="max-w-md">
            <SelectField
              id="bulk-who"
              label="Who"
              value={who}
              onChange={(event) => {
                setWho(event.target.value);
                setPreview("");
              }}
            >
              <option value="" disabled>
                Choose a saved list, or everyone who matches
              </option>
              {lists.map((list) => (
                <option key={list.id} value={list.id}>
                  {list.name}
                </option>
              ))}
              <option value={EVERYONE}>Everyone who matches</option>
            </SelectField>
          </div>
          {who === EVERYONE && <FilterRows id="bulk-filter" legend="Contacts who…" filter={filter} onChange={setFilter} />}
          <p aria-live="polite" className="min-h-5 text-sm font-medium [overflow-wrap:anywhere]">
            {preview}
          </p>

          <fieldset className="flex min-w-0 flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">When</legend>
            <label className="flex min-h-6 items-center gap-2 text-sm">
              <input type="radio" name="bulk-when" className="size-4" checked={now} onChange={() => setNow(true)} />
              Now
            </label>
            <label className="flex min-h-6 items-center gap-2 text-sm">
              <input type="radio" name="bulk-when" className="size-4" checked={!now} onChange={() => setNow(false)} />
              At a set time
            </label>
            {!now && (
              <div className="max-w-xs">
                <TextField id="bulk-at" label="Date and time" type="datetime-local" hint={`In the client's time zone (${zone}).`} value={at} error={fieldErrors.at} onChange={(event) => setAt(event.target.value)} />
              </div>
            )}
          </fieldset>

          <fieldset className="flex min-w-0 flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">Spread out</legend>
            <label className="flex min-h-6 items-center gap-2 text-sm">
              <input type="checkbox" className="size-4" checked={spread} onChange={(event) => setSpread(event.target.checked)} />
              Add them in batches
            </label>
            {spread && (
              <div className="flex flex-wrap items-start gap-3">
                <div className="w-40">
                  <TextField id="bulk-size" label="Contacts per batch" type="number" inputMode="numeric" min={1} max={1000} value={size} error={fieldErrors["batch.size"]} onChange={(event) => setSize(event.target.value)} />
                </div>
                <div className="w-28">
                  <TextField id="bulk-every" label="Every" type="number" inputMode="numeric" min={1} value={every} error={fieldErrors["batch.every"]} onChange={(event) => setEvery(event.target.value)} />
                </div>
                <div className="w-48">
                  <SelectField id="bulk-unit" label="Minutes, hours or days" value={unit} onChange={(event) => setUnit(event.target.value as BulkBatch["unit"])}>
                    {UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </SelectField>
                </div>
              </div>
            )}
          </fieldset>

          {canManage ? (
            <div>
              <Button ref={startRef} type="submit" disabled={pending}>
                Start
              </Button>
            </div>
          ) : (
            <p>Only owners and admins start a bulk add.</p>
          )}
          <FormError id="bulk-error" message={error} />
          <p aria-live="polite" className="min-h-5 text-sm font-medium">
            {done}
          </p>
        </form>
      )}
    </section>
  );
}
