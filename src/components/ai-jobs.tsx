"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AppLink } from "@/components/app-link";
import { Switch, UNAVAILABLE, type Unavailable } from "@/components/ai-replies-settings";
import { FormError } from "@/components/text-field";
import { useSubmit } from "@/components/use-submit";
import { setAiJob, setAiReplies } from "@/lib/actions/ai-replies";
import { AI_JOBS, type AiJob } from "@/lib/ai/activity-words";
import { UNLOCK_AT, unlockWords } from "@/lib/conversations/autopilot-rules";

// AIO-1 fix round 1, item 12 (Renan: "yes add a switch for each job"): Settings, AI. One switch per AI job, each with its one sentence, saved
// when it changes; the status line says what changed. Settings, AI replies' two switches (ai_replies_set: Auto-pilot, unlocked at 20
// suggested replies, and "Suggest a reply when a text comes in", both off until turned on) are the same controls here, never second ones:
// Auto-pilot is its job's switch, and the automatic suggestion sits under Suggested replies, whose own switch stops every suggestion. The
// all-off switch above still wins.
// Fix round 2 (correctness F2): those two are pressable only where they can turn on, with Settings, AI replies' words and values (why AI
// replies are not used for this business, and Auto-pilot's unlock count); as there, a switch that is on can always be turned off.
export function AiJobs({ clientId, jobs, on, autoSuggest, allOff, unavailable, sent }: {
  clientId: number;
  jobs: AiJob[]; // the jobs this client has, in AI_JOBS' order
  on: Record<AiJob, boolean>;
  autoSuggest: boolean;
  allOff: boolean;
  unavailable: Unavailable | null; // getAiRepliesState's, as Settings, AI replies reads it
  sent: number; // suggested replies sent toward Auto-pilot's unlock
}) {
  const router = useRouter();
  const { busy, error, submit } = useSubmit();
  const [status, setStatus] = useState("");
  const [state, setState] = useState({ ...on, autoSuggest });
  // why each of the two cannot turn on, or null
  const cannot = {
    autopilot: unavailable ? UNAVAILABLE[unavailable] : sent >= UNLOCK_AT ? null : `${unlockWords(sent)}. Auto-pilot unlocks at ${UNLOCK_AT}, so the team sees how suggested replies read first.`,
    autoSuggest: unavailable ? UNAVAILABLE[unavailable] : null,
  };
  const flip = async (job: AiJob | "autoSuggest", value: boolean) => {
    const before = state;
    setStatus("");
    setState({ ...state, [job]: value });
    const replies = { clientId, autoPilot: job === "autopilot" ? value : state.autopilot, autoSuggest: job === "autoSuggest" ? value : state.autoSuggest };
    const saved = await submit(() => (job === "autopilot" || job === "autoSuggest" ? setAiReplies(replies) : setAiJob({ clientId, job, on: value })));
    if (saved === null) return setState(before); // a refusal puts it back (its words under the list)
    setStatus(job === "autoSuggest" ? (value ? "A reply is suggested when a text comes in." : "No reply is suggested when a text comes in.") : `${AI_JOBS[job].name} is ${value ? "on" : "off"}.`);
    router.refresh();
  };
  return (
    <section aria-labelledby="ai-jobs-title" className="flex max-w-2xl flex-col gap-3">
      <h3 id="ai-jobs-title" className="section-title">AI jobs</h3>
      <p className="meta max-w-prose">
        {allOff
          ? "AI is off for this client, so none of these runs until it is turned back on. Each job keeps its own switch for then."
          : "Turn one job off and the others keep working. A job that is off does nothing until it is turned back on."}
      </p>
      <ul className="card flex flex-col divide-y p-0">
        {jobs.map((job) => (
          <li key={job} className="p-4">
            <Switch
              id={`ai-job-${job}`}
              label={AI_JOBS[job].name}
              note={job === "autopilot" && cannot.autopilot ? `${AI_JOBS[job].sentence} ${cannot.autopilot}` : AI_JOBS[job].sentence}
              checked={state[job]}
              disabled={busy || (job === "autopilot" && cannot.autopilot !== null && !state.autopilot)}
              onChange={(value) => void flip(job, value)}
            />
            {job === "suggest" && (
              <div className="mt-3 border-l-2 pl-4">
                <Switch
                  id="ai-job-auto-suggest"
                  label="Suggest a reply when a text comes in"
                  note={`The same switch as Settings, AI replies. A suggested reply waits above the message box; nothing is sent until someone presses Send.${cannot.autoSuggest ? ` ${cannot.autoSuggest}` : ""}`}
                  checked={state.autoSuggest}
                  disabled={busy || (cannot.autoSuggest !== null && !state.autoSuggest)}
                  onChange={(value) => void flip("autoSuggest", value)}
                />
              </div>
            )}
            {job === "autopilot" && (
              <p className="meta mt-2">
                The same switch as <AppLink href={`/clients/${clientId}/settings/ai-replies`}>Settings, AI replies</AppLink>, where its hours and
                its unlock are.
              </p>
            )}
          </li>
        ))}
      </ul>
      <FormError id="ai-jobs-error" message={error} />
      <p role="status" className="meta min-h-5">{status}</p>
    </section>
  );
}
