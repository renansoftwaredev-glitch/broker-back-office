"use client";

import { CircleCheck, Lock } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AppLink } from "@/components/app-link";
import { FormError } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { setAiReplies } from "@/lib/actions/ai-replies";
import { AUTO_PER_DAY, UNLOCK_AT, unlockWords } from "@/lib/conversations/autopilot-rules";

// Task R4c-2 (EN339, EN354): Settings, AI replies. "Auto-pilot for texts" is locked, with the count, until UNLOCK_AT suggested replies were
// sent; then owners and admins turn it on. "Suggest a reply when a text comes in" needs no count. Each switch is a native checkbox with the
// switch role, saved when it changes; the status line says what changed. Staff-only words: the customer never sees any of this.

export type Unavailable = "status_only" | "healthcare" | "no_ai" | "demo";
// AIO-1 fix round 2 (correctness F2): Settings, AI shows the same words beside the same two switches (ai-jobs.tsx)
export const UNAVAILABLE: Record<Unavailable, string> = {
  status_only: "AI replies are never used for funding or credit repair businesses.",
  healthcare: "AI replies are not used for businesses whose industry pack handles health information.",
  no_ai: "This business's plan has no AI. An owner can add it in Settings, Plan.",
  demo: "Demo businesses do not use AI replies.",
};

export function AiRepliesSettings({ clientId, admin, unavailable, autoPilot, autoSuggest, sent, hoursSet }: {
  clientId: number;
  admin: boolean;
  unavailable: Unavailable | null;
  autoPilot: boolean;
  autoSuggest: boolean;
  sent: number;
  hoursSet: boolean;
}) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [status, setStatus] = useState("");
  // the switches move at once; a refusal puts them back (its words under the cards)
  const [on, setOn] = useState({ autoPilot, autoSuggest });
  const unlocked = sent >= UNLOCK_AT;
  const save = async (next: { autoPilot: boolean; autoSuggest: boolean }, words: string) => {
    const before = on;
    setStatus("");
    setOn(next);
    if ((await submit(() => setAiReplies({ clientId, ...next }))) === null) return setOn(before);
    setStatus(words);
    router.refresh();
  };
  // review m8: a switch that is on can always be turned off, even when the client is no longer eligible
  const off = (isOn: boolean) => !admin || busy || (unavailable !== null && !isOn);

  return (
    <section aria-labelledby="ai-replies-title" className="flex min-w-0 flex-col gap-4">
      <h2 id="ai-replies-title" className="section-title">AI replies</h2>
      {unavailable && <p className="meta max-w-prose">{UNAVAILABLE[unavailable]}</p>}
      <div className="grid gap-4 xl:grid-cols-2 xl:items-start">
        <div className="card flex min-w-0 flex-col gap-3 p-5">
          <Switch
            id="auto-pilot"
            label="Auto-pilot for texts"
            note="Answers texts as the business during business hours, through every sending rule. It answers from the conversation, your business details and your receptionist knowledge. A text that comes while closed waits for the opening, up to 12 hours. Hands a conversation to a person when it should."
            checked={on.autoPilot}
            disabled={off(on.autoPilot) || (!unlocked && !on.autoPilot)}
            onChange={(value) => save({ ...on, autoPilot: value }, value ? "Auto-pilot is on." : "Auto-pilot is off.")}
          />
          {unlocked ? (
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <CircleCheck aria-hidden="true" className="size-4 shrink-0 text-success" />
              {unlockWords(sent)}.
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-secondary">
                <div className="h-full bg-primary" style={{ width: `${Math.min(100, (sent / UNLOCK_AT) * 100)}%` }} />
              </div>
              <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
                <Lock aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                {`${unlockWords(sent)}. Auto-pilot unlocks at ${UNLOCK_AT}, so the team sees how suggested replies read first.`}
              </p>
            </div>
          )}
          {on.autoPilot && !hoursSet && (
            <p className="text-sm text-warning">
              {/* review m7: what happens, under Ruling EN358 */}
              No business hours are set, so Auto-pilot never replies: each text waits 12 hours, then goes to a person as a task.{" "}
              <AppLink href={`/clients/${clientId}/settings/business-hours`}>Set business hours</AppLink>
            </p>
          )}
          <div className="flex flex-col gap-1.5 text-sm">
            <p className="font-medium">It hands a conversation to a person (a task and the tag Needs a person) when</p>
            <ul className="ml-5 list-disc text-muted-foreground">
              <li>the contact asks for a person</li>
              <li>it is unsure, or a reply would break a rule</li>
              <li>money, prices, discounts, offers, dates or funding come up</li>
              <li>{`it has replied ${AUTO_PER_DAY} times today in that conversation`}</li>
              <li>a text has waited 12 hours for business hours</li>
            </ul>
            <p className="text-muted-foreground">A team member&apos;s reply pauses it in that conversation for 24 hours. Pause it in one conversation from the conversation&apos;s More menu.</p>
          </div>
        </div>
        <div className="card flex min-w-0 flex-col gap-3 p-5">
          <Switch
            id="auto-suggest"
            label="Suggest a reply when a text comes in"
            note="A suggested reply waits above the message box. Nothing is sent until someone presses Send."
            checked={on.autoSuggest}
            disabled={off(on.autoSuggest)}
            onChange={(value) => save({ ...on, autoSuggest: value }, value ? "Suggested replies are on." : "Suggested replies are off.")}
          />
        </div>
      </div>
      <FormError id="ai-replies-error" message={error} />
      <p role="status" className="meta min-h-5">{status}</p>
    </section>
  );
}

export function Switch({ id, label, note, checked, disabled, onChange }: { id: string; label: string; note: string; checked: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={id} className="font-semibold">{label}</label>
        <span id={`${id}-note`} className="meta">{note}</span>
      </div>
      <input
        id={id}
        type="checkbox"
        role="switch"
        className="mt-0.5 size-5 shrink-0 accent-primary disabled:cursor-not-allowed"
        checked={checked}
        disabled={disabled}
        aria-describedby={`${id}-note`}
        onChange={(event) => onChange(event.target.checked)}
      />
    </div>
  );
}
