"use client";

import { Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { FormError } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { useSubmit } from "@/components/use-submit";
import { saveScoringRules, startSuggestedRules } from "@/lib/actions/scoring";
import { pointsOf, ruleSentence, SCORING_KINDS, type ScoringKind, scoringDoes, SUGGESTED_SCORING_RULES } from "@/lib/automation/scoring";

// Settings → Scoring (Task 71): every event a rule may score, each as a sentence ("When someone pays, add 20 points.") with its points and
// an on/off switch, saved together. Owners and admins edit; staff read the sentences. With no rule yet, one click starts the suggested ones.

export type ScoringRuleRow = { event_kind: string; points: number; enabled: boolean };
type Draft = { sign: "add" | "take"; points: string; enabled: boolean };

const draftOf = (rule: ScoringRuleRow | undefined): Draft =>
  rule ? { sign: rule.points < 0 ? "take" : "add", points: String(Math.abs(rule.points)), enabled: rule.enabled } : { sign: "add", points: "", enabled: false };
const SUGGESTED_WORDS = SUGGESTED_SCORING_RULES.map((r) => `${scoringDoes(r.event_kind).replace(/^\w/, (c) => c.toUpperCase())} +${r.points}`).join(", ");

export function ScoringRules({ clientId, rules, admin }: { clientId: number; rules: ScoringRuleRow[]; admin: boolean }) {
  const byKind = new Map(rules.map((r) => [r.event_kind, r]));
  if (!admin) {
    return (
      <section aria-labelledby="scoring-title" className="card flex min-w-0 flex-col gap-3 p-5">
        <h2 id="scoring-title" className="section-title">Scoring rules</h2>
        {rules.length === 0 ? (
          <p className="meta">No scoring rules yet. An owner or admin can start them here.</p>
        ) : (
          <ul className="flex flex-col divide-y rounded-md border">
            {SCORING_KINDS.filter((kind) => byKind.has(kind)).map((kind) => {
              const rule = byKind.get(kind)!;
              return (
                <li key={kind} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3">
                  <span className={rule.enabled ? "" : "text-muted-foreground"}>{ruleSentence(rule)}</span>
                  <span className="meta">{rule.enabled ? "On" : "Off"}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    );
  }
  return (
    <>
      {rules.length === 0 && <StartSuggested clientId={clientId} />}
      {/* the suggested rules arrive by a refresh: the form starts again from them (a save keeps the form as typed) */}
      <RulesForm key={rules.length === 0 ? "none" : "some"} clientId={clientId} byKind={byKind} />
    </>
  );
}

function StartSuggested({ clientId }: { clientId: number }) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  return (
    <section aria-labelledby="scoring-start-title" className="card flex min-w-0 flex-col gap-4 border-brand/30 bg-gradient-to-b from-brand-soft to-card to-70% p-5">
      <div className="flex items-start gap-3">
        <Sparkles aria-hidden="true" className="mt-1 size-[18px] shrink-0 text-brand" />
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="scoring-start-title" className="section-title">Start scoring with one click</h2>
          <p className="meta max-w-prose">{SUGGESTED_WORDS}. These are Trifecta&apos;s starting points; change them any time.</p>
        </div>
      </div>
      <div>
        <Button
          type="button"
          disabled={busy}
          onClick={async () => {
            if (await submit(() => startSuggestedRules({ client_id: clientId }))) router.refresh();
          }}
        >
          Start with the suggested rules
        </Button>
      </div>
      <FormError id="scoring-start-error" message={error} />
    </section>
  );
}

function RulesForm({ clientId, byKind }: { clientId: number; byKind: Map<string, ScoringRuleRow> }) {
  const router = useRouter();
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const [drafts, setDrafts] = useState<Record<ScoringKind, Draft>>(() => Object.fromEntries(SCORING_KINDS.map((kind) => [kind, draftOf(byKind.get(kind))])) as Record<ScoringKind, Draft>);
  const [errors, setErrors] = useState<Partial<Record<ScoringKind, string>>>({});
  const [status, setStatus] = useState("");
  const set = (kind: ScoringKind, change: Partial<Draft>) => setDrafts((all) => ({ ...all, [kind]: { ...all[kind], ...change } }));

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("");
    // a rule with no points is not saved; one switched on needs them (the server says which, by the kinds sent)
    const sent = SCORING_KINDS.filter((kind) => drafts[kind].enabled || drafts[kind].points.trim() !== "");
    const local: Partial<Record<ScoringKind, string>> = {};
    for (const kind of sent) {
      if (drafts[kind].points.trim() === "") local[kind] = "Enter the points, or switch it off";
      else if (pointsOf(drafts[kind].sign, drafts[kind].points) === null) local[kind] = "Enter a whole number from 1 to 100, with no sign. Choose add or take away.";
    }
    setErrors(local);
    if (Object.keys(local).length > 0) {
      formRef.current?.querySelector<HTMLElement>(`#points-${SCORING_KINDS.indexOf(Object.keys(local)[0] as ScoringKind)}`)?.focus();
      return;
    }
    const rules = sent.map((kind) => ({ event_kind: kind, points: pointsOf(drafts[kind].sign, drafts[kind].points)!, enabled: drafts[kind].enabled }));
    const saved = await submit(() => saveScoringRules({ client_id: clientId, rules }));
    if (!saved) return;
    setStatus("Saved. The rules count events from now on.");
    router.refresh();
  }

  // the server's field errors name rules by their place in what was sent
  const sentKinds = SCORING_KINDS.filter((kind) => drafts[kind].enabled || drafts[kind].points.trim() !== "");
  const errorOf = (kind: ScoringKind) => errors[kind] ?? fieldErrors[`rules.${sentKinds.indexOf(kind)}.points`] ?? null;
  return (
    <section aria-labelledby="scoring-title" className="card flex min-w-0 flex-col gap-4 p-5">
      <div className="flex flex-col gap-1">
        <h2 id="scoring-title" className="section-title">Scoring rules</h2>
        <p className="meta max-w-prose">
          Each contact gets one score from what they do. A rule counts events from when it is saved; earlier events are not counted again. A score never goes below 0.
        </p>
      </div>
      <form ref={formRef} method="post" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <ul className="flex flex-col divide-y rounded-md border">
          {SCORING_KINDS.map((kind, i) => {
            const draft = drafts[kind];
            const does = scoringDoes(kind);
            const message = errorOf(kind);
            return (
              <li key={kind} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                    <span className={draft.enabled ? "" : "text-muted-foreground"}>When someone {does},</span>
                    <span className="inline-flex items-center gap-2">
                      <label htmlFor={`sign-${i}`} className="sr-only">Add or take away points when someone {does}</label>
                      <select
                        id={`sign-${i}`}
                        value={draft.sign}
                        onChange={(event) => set(kind, { sign: event.target.value === "take" ? "take" : "add" })}
                        className="h-8 rounded-md border border-input bg-card px-2 text-sm"
                      >
                        <option value="add">add</option>
                        <option value="take">take away</option>
                      </select>
                      <label htmlFor={`points-${i}`} className="sr-only">Points when someone {does}</label>
                      <input
                        id={`points-${i}`}
                        inputMode="numeric"
                        autoComplete="off"
                        value={draft.points}
                        aria-invalid={message ? true : undefined}
                        aria-describedby={message ? `points-${i}-error` : undefined}
                        onChange={(event) => set(kind, { points: event.target.value })}
                        className="h-8 w-[4.5rem] rounded-md border border-input bg-card px-2 text-right text-sm tabular-nums aria-invalid:border-destructive"
                      />
                      <span>points.</span>
                    </span>
                  </p>
                  <FormError id={`points-${i}-error`} message={message} />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={draft.enabled}
                    aria-label={`Score when someone ${does}`}
                    onClick={() => set(kind, { enabled: !draft.enabled })}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border-2 border-transparent transition-colors ${draft.enabled ? "bg-primary" : "bg-input"}`}
                  >
                    <span aria-hidden="true" className={`size-5 rounded-full bg-card shadow-xs transition-transform ${draft.enabled ? "translate-x-5" : "translate-x-0"}`} />
                  </button>
                  <span aria-hidden="true" className="w-7 text-sm text-muted-foreground">{draft.enabled ? "On" : "Off"}</span>
                </div>
              </li>
            );
          })}
        </ul>
        <FormError id="scoring-error" message={error && Object.keys(fieldErrors).length === 0 ? error : null} />
        <div className="flex flex-wrap items-center gap-4">
          <Button type="submit" disabled={busy}>Save rules</Button>
          <p role="status" className="min-h-5 text-sm">{status}</p>
        </div>
      </form>
    </section>
  );
}
