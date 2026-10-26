"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useId, useState } from "react";
import { FormError, TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { addDncNumbers, checkDncImport, finishDncArea, startDncImport } from "@/lib/actions/calls";
import type { ActionResult } from "@/lib/actions/result";
import { dayWords, plural } from "@/lib/format";
import { DNC_MAX_AGE_DAYS, dncBadLineWords, dncChunks, parseDncFile } from "@/lib/outreach/dnc";

// Task R6a-6 (spec "Phone rules"; EN443): Settings, Phone numbers in Trifecta's own account. Sales calls check the national do-not-call list
// of the number's area code (call_start: OB021, OB022); each list counts for 31 days from its download. Every member reads the lists; an
// owner uploads a new full download: the file is read in this browser (one line that is not a number refuses it), sent in parts and
// checked (a list under 90% of the one it would replace refuses the whole upload, keeping the old lists), then each area code is saved.
export type DncList = { area_code: string; downloaded_on: string; numbers: number; current: boolean };

const until = (day: string) => dayWords(new Date(Date.parse(`${day}T12:00:00Z`) + DNC_MAX_AGE_DAYS * 86_400_000).toISOString());
const today = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};

export function DncLists({ clientId, lists, owner }: { clientId: number; lists: DncList[]; owner: boolean }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const errorId = useId();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    const form = new FormData(event.currentTarget);
    const file = form.get("file");
    const downloadedOn = String(form.get("downloaded_on") ?? "");
    const done = await submit(async (): Promise<ActionResult<string>> => {
      if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Choose the list's file.", fieldErrors: { file: "Choose the list's file." } };
      const parsed = parseDncFile(await file.text());
      if (parsed.bad.length) return { ok: false, error: dncBadLineWords(parsed.bad), fieldErrors: { file: dncBadLineWords(parsed.bad) } };
      if (parsed.numbers.length === 0) return { ok: false, error: "No phone numbers were found in this file.", fieldErrors: { file: "No phone numbers were found in this file." } };
      const started = await startDncImport({ clientId, downloadedOn });
      if (!started.ok) return started;
      const importId = started.data.importId;
      const chunks = dncChunks(parsed.numbers);
      for (const [i, numbers] of chunks.entries()) {
        setStatus(`Uploading part ${i + 1} of ${chunks.length}.`);
        const added = await addDncNumbers({ clientId, importId, numbers });
        if (!added.ok) return added;
      }
      const checked = await checkDncImport({ clientId, importId });
      if (!checked.ok) return checked;
      let total = 0;
      for (const area of checked.data.areas) {
        setStatus(`Saving the list of area code ${area.area_code}.`);
        const saved = await finishDncArea({ clientId, importId, areaCode: area.area_code });
        if (!saved.ok) return saved;
        total += saved.data.numbers;
      }
      const codes = checked.data.areas.map((a) => a.area_code);
      return { ok: true, data: `Uploaded ${plural(total, "number")} for area code${codes.length === 1 ? "" : "s"} ${codes.join(", ")}.` };
    });
    setStatus(done ?? "");
    if (done) {
      formRef.current?.reset();
      router.refresh();
    }
  }

  return (
    <section aria-labelledby="dnc-title" className="card flex min-w-0 flex-col gap-2 px-5 py-4 max-md:px-4">
      <h2 id="dnc-title" className="section-title">
        Do-not-call lists
      </h2>
      <p className="meta max-w-prose">
        Sales calls check the national do-not-call list for the number&apos;s area code, and skip a number on it. A list counts for {DNC_MAX_AGE_DAYS} days from
        the day it was downloaded; after that, sales calls to its area code stop until a new one is uploaded. Test calls are not sales calls.
      </p>
      {lists.length === 0 ? (
        <p className="text-sm">No lists yet, so no sales calls go out.</p>
      ) : (
        <ul aria-label="Do-not-call lists" className="flex flex-col gap-1 text-sm">
          {lists.map((l) => (
            <li key={l.area_code}>
              <span className="font-medium">{l.area_code}</span>: {plural(l.numbers, "number")}, downloaded {dayWords(`${l.downloaded_on}T12:00:00Z`)}.{" "}
              {l.current ? `Counts until ${until(l.downloaded_on)}.` : <span className="text-destructive">Too old: sales calls to this area code are stopped.</span>}
            </li>
          ))}
        </ul>
      )}
      {owner ? (
        <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex max-w-xl flex-col gap-3">
          <TextField id="dnc-file" name="file" label="List file" type="file" accept=".txt,.csv,text/plain,text/csv" hint="The full list of each area code, as a text file, unzipped. Not a list of changes." error={fieldErrors.file} />
          {/* today in this browser's zone, which the server's render may not share */}
          <TextField id="dnc-day" name="downloaded_on" label="Downloaded on" type="date" defaultValue={today()} required error={fieldErrors.downloadedOn} suppressHydrationWarning />
          <div>
            <Button type="submit" disabled={busy} aria-describedby={error ? errorId : undefined}>
              Upload list
            </Button>
          </div>
          <FormError id={errorId} message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
          <p role="status" className="min-h-5 text-sm">
            {status}
          </p>
        </form>
      ) : (
        <p className="meta">Only an owner uploads the lists.</p>
      )}
    </section>
  );
}
