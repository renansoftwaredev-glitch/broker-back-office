"use client";

import { ArrowDown, ArrowUp, CircleAlert, Info, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { control, FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { saveRun } from "@/lib/actions/outreach";
import { previewRunAction, startRun } from "@/lib/actions/prospecting";
import { type Area } from "@/lib/outreach/areas";
import { didntRows, strengthWords, TRADES } from "@/lib/outreach/lead-words";
import type { Preview } from "@/lib/outreach/preview";
import type { RUN_SOURCES } from "@/lib/outreach/types";
import { cappedMode, type EmailMode, modeCeilingWords } from "@/lib/outreach/review-rules";

// New run (Task R6a-7; lead engine spec rev 8 "How a run moves" (Draft), Screen decision 5; the mock design/mocks/r6/new-run.html): six steps,
// each Next saving the run as a draft (R6a-1's saveRun; nothing runs until Start). Step 2 refuses a Texas area while Texas is off, in words
// (EN416, OB017). Step 6's preview runs the free steps on up to 50 of the area's businesses and writes nothing; paid contact data is not built
// yet, so it says so (R6a-9 adds its estimate, carry C229). Start (owners and admins) moves the draft through Review to Running; a refused
// start says what is missing.

export type Draft = {
  id: number | null; name: string; trades: string[]; areas: Area[]; sources: (typeof RUN_SOURCES)[number][]; weeklyTarget: number | null; minStrength: number;
  emailMode: "by_hand" | "automatic" | "off"; dailyCap: number | null; workflowId: number | null; calendarId: number | null; endsOn: string | null;
  reviewers: string[]; // R6b-4 fix round 1 (EN467, Q2): the people besides owners and admins who approve its emails
};
type Choice = { key: string; label: string; disabled: boolean };
const STEPS = ["Kind", "Trades, area and schedule", "Sources", "Evidence and target", "Sending and caps", "Preview"] as const;
const NEXT = ["Next: Trades and area", "Next: Sources", "Next: Evidence and target", "Next: Sending and caps", "Next: Preview"] as const;
const OFFLINE = "Could not reach the server. Check your connection and try again.";

export function NewRun({ clientId, draft: start, choices, areas: known, workflows, calendars, canStart, texas, ceiling, duplicate = false, team = [] }: {
  clientId: number; draft: Draft; choices: Choice[]; areas: Area[]; workflows: { id: number; name: string }[]; calendars: { id: number; name: string }[];
  canStart: boolean; texas: boolean; ceiling: EmailMode; duplicate?: boolean; team?: { userId: string; email: string }[];
}) {
  const router = useRouter();
  const [draft, setDraft] = useState(start);
  // a draft that exists, or a Duplicate (fix round 1, B6), opens at its trades and areas: its kind is known
  const [step, setStep] = useState(start.id || duplicate ? 1 : 0);
  const [kind, setKind] = useState<"prospecting" | "winback" | null>(start.id || duplicate ? "prospecting" : null);
  const [pick, setPick] = useState("");
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [refused, setRefused] = useState<string[]>([]);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  useEffect(() => {
    if (moved.current) heading.current?.focus(); // a new step: its heading, so a screen reader hears where it is
    moved.current = true;
  }, [step]);
  const set = (change: Partial<Draft>) => setDraft((d) => ({ ...d, ...change }));

  function missing(): string[] {
    if (step === 0) return kind === "prospecting" ? [] : ["Pick a kind of run to go on."];
    if (step !== 1) return [];
    return [
      ...(draft.name.trim() ? [] : ["Name the run"]),
      ...(draft.trades.length ? [] : ["Pick at least one trade"]),
      ...(draft.areas.length ? [] : ["Add at least one area"]),
    ];
  }
  async function save(): Promise<number | null> {
    const result = await saveRun({
      clientId, id: draft.id, kind: "prospecting", name: draft.name, trades: draft.trades, areas: draft.areas, sources: draft.sources, weeklyTarget: draft.weeklyTarget,
      minStrength: draft.minStrength, emailMode: draft.emailMode, dailyCap: draft.dailyCap, workflowId: draft.workflowId, calendarId: draft.calendarId, endsOn: draft.endsOn,
      reviewers: draft.reviewers,
    });
    if (!result.ok) {
      setError(result.error);
      setProblems(Object.values(result.fieldErrors ?? {}));
      return null;
    }
    if (draft.id === null) {
      set({ id: result.data.runId });
      window.history.replaceState(null, "", `/clients/${clientId}/prospecting/new?run=${result.data.runId}`);
    }
    return result.data.runId;
  }
  async function go(to: number, saving = true) {
    const gaps = to > step ? missing() : [];
    setProblems(gaps);
    setError(null);
    if (gaps.length) return;
    if (step >= 1 && saving) {
      setBusy(true);
      try {
        if ((await save()) === null) return;
      } catch {
        setError(OFFLINE);
        return;
      } finally {
        setBusy(false);
      }
    }
    setStep(to);
  }
  async function runPreview() {
    if (!draft.id) return;
    setBusy(true);
    setError(null);
    try {
      const result = await previewRunAction({ clientId, runId: draft.id });
      if (result.ok) setPreview(result.data);
      else setError(result.error);
    } catch {
      setError(OFFLINE);
    }
    setBusy(false);
  }
  async function begin() {
    if (!draft.id) return;
    setBusy(true);
    setError(null);
    try {
      if ((await save()) === null) return setBusy(false);
      const result = await startRun({ clientId, runId: draft.id });
      if (!result.ok) setError(result.error);
      else if (result.data.problems.length) setRefused(result.data.problems);
      else return router.push(`/clients/${clientId}/prospecting/runs/${draft.id}`);
    } catch {
      setError(OFFLINE);
    }
    setBusy(false);
  }

  const area = (key: string) => known.find((a) => a.key === key)!;
  const move = (i: number, by: number) => {
    const next = [...draft.areas];
    [next[i], next[i + by]] = [next[i + by]!, next[i]!];
    set({ areas: next });
  };

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="flex min-w-0 flex-col gap-5">
        <ol aria-label="Steps" className="flex flex-wrap gap-x-4 gap-y-1 border-b pb-3 text-sm">
          {STEPS.map((name, i) => (
            <li key={name} aria-current={i === step ? "step" : undefined} className={cn("text-muted-foreground", i === step && "font-semibold text-foreground")}>
              {i + 1}. {name}
              {i < step && <span className="sr-only"> (done)</span>}
            </li>
          ))}
        </ol>
        <section aria-labelledby="step-title" className="card flex min-w-0 flex-col gap-5 p-6 max-md:p-4">
          <div>
            <p className="meta">Step {step + 1} of 6 · {STEPS[step]}</p>
            <h2 id="step-title" ref={heading} tabIndex={-1} className="font-heading text-[1.375rem] leading-[1.875rem] font-semibold outline-none">
              {["What kind of run?", "Trades, area and schedule", "Sources, safest first", "Evidence and weekly target", "Sending and caps", "Preview today's finding"][step]}
            </h2>
          </div>
          {problems.length > 0 && (
            <div role="alert" className="flex flex-col gap-1 rounded-md border border-destructive/40 p-3 text-sm text-destructive">
              <p className="flex items-center gap-1.5 font-medium"><CircleAlert aria-hidden="true" className="size-4" />{problems.length === 1 ? "1 thing to fix" : `${problems.length} things to fix`}</p>
              <ul className="list-disc pl-6">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
            </div>
          )}

          {step === 0 && (
            <fieldset className="flex flex-col gap-2">
              <legend className="sr-only">Kind of run</legend>
              {[["prospecting", "Prospecting", "Finds licensed local businesses in your trades and areas, checks each against its own website, and writes a first email. Only in your own account."],
                ["winback", "Win-back", "Writes to your own past customers who gave email permission. It has its own page."]].map(([value, label, does]) => (
                <label key={value} className="flex items-start gap-3 rounded-lg border p-3 has-checked:border-primary">
                  <input type="radio" name="kind" value={value} checked={kind === value} onChange={() => setKind(value as "prospecting" | "winback")} className="mt-1" />
                  <span className="flex flex-col gap-0.5"><span className="font-medium">{label}</span><span className="meta">{does}</span></span>
                </label>
              ))}
              {kind === "winback" && (
                <p className="text-sm">Win-back runs start from <a href={`/clients/${clientId}/win-back`} className="underline underline-offset-4">the Win-back page</a>.</p>
              )}
            </fieldset>
          )}

          {step === 1 && (
            <div className="flex flex-col gap-5">
              <div className="flex max-w-md flex-col gap-1.5">
                <label htmlFor="run-name" className="text-sm font-medium">Name</label>
                <input id="run-name" value={draft.name} maxLength={100} onChange={(e) => set({ name: e.target.value })} className={`h-9 ${control}`} />
              </div>
              <fieldset className="flex flex-col gap-2">
                <legend className="text-sm font-medium">Trades</legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {TRADES.map(([value, label]) => (
                    <label key={value} className="flex items-start gap-3 rounded-lg border p-3 has-checked:border-primary">
                      <input type="checkbox" checked={draft.trades.includes(value)} className="mt-1"
                        onChange={(e) => set({ trades: e.target.checked ? [...draft.trades, value] : draft.trades.filter((t) => t !== value) })} />
                      <span className="flex flex-col gap-0.5"><span className="font-medium">{label}</span>
                        <span className="meta">A licence number on their site is checked against the state&apos;s file.</span></span>
                    </label>
                  ))}
                </div>
                <p className="meta">No licence match never drops a business; it only means the lead has no licence fact.</p>
              </fieldset>
              <div className="flex flex-col gap-2">
                <h3 id="areas-title" className="text-sm font-medium">Areas, in the order to work through</h3>
                {draft.areas.length > 0 && (
                  <ol aria-labelledby="areas-title" className="flex flex-col gap-1.5">
                    {draft.areas.map((a, i) => (
                      <li key={a.key} className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-1.5 text-sm">
                        <span className="min-w-0 flex-1">{i + 1}. {a.name}, {a.state}</span>
                        <Button type="button" variant="ghost" size="icon-sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${a.name} up`}><ArrowUp aria-hidden="true" /></Button>
                        <Button type="button" variant="ghost" size="icon-sm" disabled={i === draft.areas.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${a.name} down`}><ArrowDown aria-hidden="true" /></Button>
                        <Button type="button" variant="ghost" size="icon-sm" onClick={() => set({ areas: draft.areas.filter((x) => x.key !== a.key) })} aria-label={`Remove ${a.name}`}><X aria-hidden="true" /></Button>
                      </li>
                    ))}
                  </ol>
                )}
                <div className="flex flex-wrap items-end gap-2">
                  <div className="flex min-w-0 flex-col gap-1.5">
                    <label htmlFor="area-pick" className="text-sm font-medium">Add an area</label>
                    <select id="area-pick" value={pick} onChange={(e) => setPick(e.target.value)} className={`h-9 max-w-full ${control}`}>
                      <option value="">Choose a county or a metro</option>
                      {choices.filter((c) => !draft.areas.some((a) => a.key === c.key)).map((c) => (
                        <option key={c.key} value={c.key} disabled={c.disabled}>{c.label}</option>
                      ))}
                    </select>
                  </div>
                  <Button type="button" variant="outline" disabled={!pick} onClick={() => { set({ areas: [...draft.areas, area(pick)] }); setPick(""); }}>Add area</Button>
                </div>
                <p className="meta">
                  When an area is used up, the run moves to the next one by itself and tells you.
                  {!texas && " Texas areas wait for Trifecta's Texas registration or counsel's written confirmation."}
                </p>
              </div>
              <div className="flex flex-col gap-1.5">
                <p className="text-sm font-medium">When it finds new businesses</p>
                <p className="meta">Every weekday from 5 a.m. in the account&apos;s time zone, only as many as this week&apos;s target needs.</p>
              </div>
              <div className="flex max-w-xs flex-col gap-1.5">
                <label htmlFor="run-ends" className="text-sm font-medium">End date (optional)</label>
                <input id="run-ends" type="date" value={draft.endsOn ?? ""} onChange={(e) => set({ endsOn: e.target.value || null })} className={`h-9 ${control}`} />
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="flex flex-col gap-3">
              {([["overture", "Open map data", "Finds the businesses: free, every trade. It has duplicates and closed places, so a free pre-screen and the business's own site confirm each one."],
                ["state_record", "State licence records", "Confirms a licence only: a licence number on their site, or their phone, that matches the state's file. Florida weekly."]] as const).map(([value, label, does]) => (
                <label key={value} className="flex items-start gap-3 rounded-lg border p-3 has-checked:border-primary">
                  <input type="checkbox" checked={draft.sources.includes(value)} className="mt-1"
                    onChange={(e) => set({ sources: e.target.checked ? [...draft.sources, value] : draft.sources.filter((s) => s !== value) })} />
                  <span className="flex flex-col gap-0.5"><span className="font-medium">{label}</span><span className="meta">{does}</span></span>
                </label>
              ))}
              <p className="flex items-start gap-2 rounded-lg border border-dashed p-3 text-sm">
                <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info" />
                <span><b>Paid contact data is not turned on.</b> Leads come from the free sources only.</span>
              </p>
              <p className="meta">Google Maps is never a source. On a lead, a person can show its Google listing live; only the place&apos;s ID is kept.</p>
            </div>
          )}

          {step === 3 && (
            <div className="flex flex-col gap-4">
              <fieldset className="flex flex-col gap-2">
                <legend className="text-sm font-medium">The lowest evidence a lead may have</legend>
                {[[3, "Strength 3 and up", "Recommended. Automatic: no online booking, or only a phone after hours."], [4, "Strength 4 only", "A person's test call or reviews check: about 10 to 15 leads an hour of someone's time."],
                  [2, "Strength 2 and up", "Adds site weaknesses, such as a site that doesn't fit a phone. Weaker; more leads."]].map(([value, label, does]) => (
                  <label key={value} className="flex items-start gap-3 rounded-lg border p-3 has-checked:border-primary">
                    <input type="radio" name="strength" checked={draft.minStrength === value} onChange={() => set({ minStrength: value as number })} className="mt-1" />
                    <span className="flex flex-col gap-0.5"><span className="font-medium">{label}</span><span className="meta">{does}</span></span>
                  </label>
                ))}
              </fieldset>
              <div className="flex max-w-xs flex-col gap-1.5">
                <label htmlFor="run-target" className="text-sm font-medium">Finished leads a week</label>
                <input id="run-target" type="number" inputMode="numeric" min={1} max={1000} value={draft.weeklyTarget ?? ""}
                  onChange={(e) => set({ weeklyTarget: e.target.value ? Math.round(Number(e.target.value)) : null })} className={`h-9 ${control}`} aria-describedby="run-target-hint" />
                <p id="run-target-hint" className="meta">Empty: 36 a week until the run&apos;s mailboxes set its pace.</p>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="flex flex-col gap-4">
              <fieldset className="flex flex-col gap-2">
                <legend className="text-sm font-medium">How its email goes</legend>
                {[["by_hand", "By hand", "A person presses Send on each approved email, in Sending today."], ["automatic", "Automatic", "Approved emails send by themselves in the send window, under the caps."],
                  ["off", "Off", "No email. Leads become test-call tasks."]].map(([value, label, does]) => (
                  <label key={value} className="flex items-start gap-3 rounded-lg border p-3 has-checked:border-primary has-disabled:opacity-60">
                    <input type="radio" name="mode" checked={draft.emailMode === value} disabled={cappedMode(ceiling, value as EmailMode) !== value}
                      onChange={() => set({ emailMode: value as Draft["emailMode"] })} className="mt-1" />
                    <span className="flex flex-col gap-0.5"><span className="font-medium">{label}</span><span className="meta">{does}</span></span>
                  </label>
                ))}
                {/* Task R6b-4 (Screen decision 6, carry C228): the ceiling said; the database caps a run's mode the same way when it saves */}
                <p className="meta">{modeCeilingWords(ceiling) ?? "The account's own mode in Settings, Sending is a ceiling: a run never sends more freely than it."}</p>
              </fieldset>
              {/* Task R6b-4 fix round 1 (EN467, Q2): reviewers, named by an owner or admin from the account's members */}
              <fieldset className="flex flex-col gap-1.5">
                <legend className="text-sm font-medium">Who else approves its emails</legend>
                <p className="meta">Owners and admins always may. Name others on the account who review this run&apos;s emails.</p>
                {team.length === 0 ? <p className="meta">No one else works on this account.</p> : team.map((m) => (
                  <label key={m.userId} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={draft.reviewers.includes(m.userId)} disabled={!canStart}
                      onChange={(e) => set({ reviewers: e.target.checked ? [...draft.reviewers, m.userId] : draft.reviewers.filter((r) => r !== m.userId) })} />
                    {m.email}
                  </label>
                ))}
                {!canStart && <p className="meta">Only owners and admins change who reviews.</p>}
              </fieldset>
              <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
                <div className="flex min-w-0 flex-col gap-1.5">
                  <label htmlFor="run-workflow" className="text-sm font-medium">Emails</label>
                  <select id="run-workflow" value={draft.workflowId ?? ""} onChange={(e) => set({ workflowId: e.target.value ? Number(e.target.value) : null })} className={`h-9 ${control}`}>
                    <option value="">Choose the email sequence</option>
                    {workflows.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </select>
                </div>
                <div className="flex min-w-0 flex-col gap-1.5">
                  <label htmlFor="run-calendar" className="text-sm font-medium">Booked calls go to</label>
                  <select id="run-calendar" value={draft.calendarId ?? ""} onChange={(e) => set({ calendarId: e.target.value ? Number(e.target.value) : null })} className={`h-9 ${control}`}>
                    <option value="">Choose a calendar</option>
                    {calendars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
                <div className="flex min-w-0 flex-col gap-1.5">
                  <label htmlFor="run-cap" className="text-sm font-medium">This run&apos;s daily cap</label>
                  <input id="run-cap" type="number" inputMode="numeric" min={1} max={100} value={draft.dailyCap ?? ""} aria-describedby="run-cap-hint"
                    onChange={(e) => set({ dailyCap: e.target.value ? Math.round(Number(e.target.value)) : null })} className={`h-9 ${control}`} />
                  <p id="run-cap-hint" className="meta">Empty: 100. Each mailbox still sends at most 25 a day, each domain 50, the account 100.</p>
                </div>
              </div>
            </div>
          )}

          {step === 5 && (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="outline" disabled={busy} onClick={runPreview}>Preview today&apos;s finding</Button>
                <p className="meta">The free steps on up to 50 of the first area&apos;s businesses. Nothing is written, sent or bought.</p>
              </div>
              <p role="status" className="sr-only">{busy ? "Checking businesses…" : preview ? "The preview is shown below." : ""}</p>
              {preview && <PreviewResult preview={preview} />}
              {refused.length > 0 && (
                <div role="alert" className="flex flex-col gap-1 rounded-md border border-destructive/40 p-3 text-sm">
                  <p className="font-medium text-destructive">Start is off: {refused.length === 1 ? "1 thing is missing" : `${refused.length} things are missing`}.</p>
                  <ul className="list-disc pl-6">{refused.map((r) => <li key={r}>{r}</li>)}</ul>
                </div>
              )}
            </div>
          )}

          <FormError id="new-run-error" message={error} />
          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
            {step > 0 ? <Button type="button" variant="ghost" disabled={busy} onClick={() => go(step - 1, step > 1)}>Back</Button> : <span />}
            <div className="flex flex-wrap gap-2">
              {step >= 1 && <Button type="button" variant="outline" disabled={busy} onClick={async () => { setBusy(true); try { if ((await save()) !== null) setError(null); } catch { setError(OFFLINE); } setBusy(false); }}>Save as draft</Button>}
              {step < 5 && <Button type="button" disabled={busy} onClick={() => go(step + 1)}>{NEXT[step]}</Button>}
              {step === 5 && canStart && <Button type="button" disabled={busy} onClick={begin}>Start run</Button>}
            </div>
          </div>
          {step === 5 && !canStart && <p className="meta">Owners and admins start runs. Save it as a draft and ask one of them.</p>}
        </section>
      </div>

      <aside aria-labelledby="summary-title" className="card flex h-fit flex-col gap-2 p-4 text-sm">
        <h2 id="summary-title" className="section-title">This run</h2>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
          <dt className="meta">Kind</dt><dd>Prospecting</dd>
          <dt className="meta">Name</dt><dd className="[overflow-wrap:anywhere]">{draft.name || "Not named yet"}</dd>
          <dt className="meta">Trades</dt><dd>{TRADES.filter(([v]) => draft.trades.includes(v)).map(([, l]) => l).join(", ") || "None yet"}</dd>
          <dt className="meta">Areas</dt><dd>{draft.areas.map((a) => a.name).join(", ") || "None yet"}</dd>
          <dt className="meta">Evidence</dt><dd>Strength {draft.minStrength} and up</dd>
        </dl>
        <p className="meta">Nothing runs and nothing is spent until you press Start. The preview runs only the free steps.</p>
      </aside>
    </div>
  );
}

function PreviewResult({ preview }: { preview: Preview }) {
  if (preview.skipped === "OB017") {
    return <p role="alert" className="text-sm text-destructive">Texas is off: prospecting in Texas needs Trifecta&apos;s Texas registration or counsel&apos;s written confirmation first.</p>;
  }
  const rows = didntRows(preview.didnt);
  const finishing = preview.finish.length;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className="font-medium">Free steps ran on {preview.candidates} of today&apos;s businesses.</p>
        <p className="meta">Nothing paid ran, nothing was written or sent, and no one was contacted.</p>
      </div>
      <dl className="grid gap-3 sm:grid-cols-3">
        {([["Businesses checked", preview.candidates - preview.unchecked], ["Would finish", finishing], ["Not checked yet", preview.unchecked]] as const).map(([label, n]) => (
          <div key={label} className="flex flex-col gap-1 rounded-lg border px-4 py-3">
            <dt className="meta">{label}</dt>
            <dd className="text-2xl font-semibold tabular-nums">{n}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm">Paid contact data is not turned on.</p>
      {finishing > 0 && (
        <div className="flex flex-col gap-1.5">
          <h3 id="finish-title" className="text-sm font-medium">The {finishing} that would finish</h3>
          <ul aria-labelledby="finish-title" className="flex flex-col divide-y rounded-md border">
            {preview.finish.map((f) => (
              <li key={`${f.name}-${f.city}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="min-w-0"><span className="font-medium">{f.name}</span><span className="meta block">{f.city ?? "No city"}{f.licensed ? " · Licence confirmed" : ""}</span></span>
                <span className="meta">{strengthWords(f.strength, f.hook)}</span>
              </li>
            ))}
          </ul>
          <p className="meta">Their emails are written only after Start.</p>
        </div>
      )}
      {rows.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <h3 id="why-title" className="text-sm font-medium">Why the others didn&apos;t make it</h3>
          <ul aria-labelledby="why-title" className="flex flex-col gap-1 text-sm">
            {rows.map((r) => (
              <li key={r.words} className="flex justify-between gap-3 border-b py-1 last:border-0"><span>{r.words}</span><span className="font-medium tabular-nums">{r.count}</span></li>
            ))}
          </ul>
        </div>
      )}
      {preview.flagged > 0 && (
        <p className="text-sm">{preview.flagged === 1 ? "1 site looks" : `${preview.flagged} sites look`} like lead-generation or directory pages. Once the run starts, they wait in Check these for a person.</p>
      )}
    </div>
  );
}
