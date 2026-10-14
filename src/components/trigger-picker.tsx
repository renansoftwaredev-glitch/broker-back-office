"use client";

import { ChevronDown, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useMemo, useState } from "react";
import { GroupIcon, TriggerIcon } from "@/components/workflow-icons";
import { createWorkflow } from "@/lib/actions/workflows";
import { searchTriggerPicks, TRIGGER_GROUPS, triggerPicks } from "@/lib/automation/trigger-picker";

// "Or build your own" (Task 95c, direction §2.2): what starts it comes first. A search over every trigger's title, sentence and the words
// people use, then the triggers by job, each with one line on where it comes from. Picking one creates the workflow with that trigger (named
// after it; renamed in the builder) and opens it. Nothing runs until it is published and switched on.
// 95-1 review M4: each group shows its main triggers, the rest behind "n more" (a search shows every match), and the agency's billing
// trigger is offered only in the agency's own client (`agencyOwn`).

const UNREACHABLE = "Could not reach the server. Check your connection and try again.";

// Task 97: `folder` is where the new workflow is saved (null: no folder).
export function TriggerPicker({ clientId, agencyOwn = false, folder = null }: { clientId: number; agencyOwn?: boolean; folder?: number | null }) {
  const router = useRouter();
  const ids = useId();
  const [term, setTerm] = useState("");
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const all = useMemo(() => triggerPicks({ agencyOwn }), [agencyOwn]);
  const found = searchTriggerPicks(all, term);
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const searching = term.trim() !== "";

  // the buttons stay focusable while one is being created (aria-disabled, not disabled), so a refusal finds focus where it was (95-1 M7)
  async function start(kind: string, title: string) {
    if (busy) return;
    setBusy(true);
    setSaid(`Creating a workflow that starts when: ${title}…`);
    const result = await createWorkflow({ client_id: clientId, trigger_kind: kind, folder_id: folder }).catch(() => ({ ok: false as const, error: UNREACHABLE }));
    if (result.ok) return router.push(`/clients/${clientId}/workflows/${result.data.id}?start=1`); // leaving: the list stays busy
    setBusy(false);
    setSaid(`The workflow was not created: ${result.error}`);
  }

  return (
    <section aria-labelledby={`${ids}-title`} className="card flex min-w-0 flex-col p-5 min-[1100px]:sticky min-[1100px]:top-20">
      <h2 id={`${ids}-title`} className="section-title">Or build your own</h2>
      <p className="meta">Pick what starts it. You add the steps next.</p>
      <p aria-hidden="true" className="mt-2 mb-4 font-heading text-[1.375rem] leading-[1.875rem] font-medium">
        When <span className="inline-block min-w-36 border-b-2 border-brand align-baseline">&nbsp;</span> …
      </p>
      <div className="relative mb-3">
        <label htmlFor={`${ids}-search`} className="sr-only">Search what starts it</label>
        <Search aria-hidden="true" className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
        <input
          id={`${ids}-search`}
          type="search"
          autoComplete="off"
          maxLength={60}
          value={term}
          placeholder="Search, like “stage” or “reply”"
          aria-describedby={`${ids}-count`}
          onChange={(event) => setTerm(event.target.value)}
          className="h-9 w-full rounded-md border border-input bg-card pr-3 pl-8 text-sm placeholder:text-muted-foreground"
        />
      </div>
      <p id={`${ids}-count`} aria-live="polite" className="sr-only">
        {term.trim() ? `${found.length} ${found.length === 1 ? "match" : "matches"}` : ""}
      </p>
      {found.length === 0 && <p className="meta border-t py-3">Nothing starts a workflow that way. Try another word.</p>}
      {TRIGGER_GROUPS.map((group, g) => {
        const inGroup = found.filter((pick) => pick.group === group);
        if (!inGroup.length) return null;
        const whole = searching || opened.has(group);
        const picks = whole ? inGroup : inGroup.filter((pick) => pick.top);
        const hidden = inGroup.length - picks.length;
        return (
          <div key={group} className="border-t py-2">
            <h3 id={`${ids}-group-${g}`} className="my-1 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
              <GroupIcon group={group} className="size-3.5" />
              {group}
            </h3>
            <ul aria-labelledby={`${ids}-group-${g}`} className="flex flex-col">
              {picks.map((pick) => (
                  <li key={pick.kind}>
                    <button
                      type="button"
                      aria-disabled={busy || undefined}
                      aria-labelledby={`${ids}-${pick.kind}`}
                      aria-describedby={`${ids}-${pick.kind}-does`}
                      onClick={() => void start(pick.kind, pick.title)}
                      className="flex w-full items-start gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-accent aria-disabled:opacity-60"
                    >
                      <TriggerIcon kind={pick.kind} className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                      <span className="flex min-w-0 flex-col">
                        <span id={`${ids}-${pick.kind}`} className="font-medium">{pick.title}</span>
                        <span id={`${ids}-${pick.kind}-does`} className="text-[0.78rem] leading-[1.125rem] text-muted-foreground">{pick.does}</span>
                      </span>
                    </button>
                  </li>
              ))}
            </ul>
            {hidden > 0 && (
              <button
                type="button"
                className="ml-2 inline-flex min-h-6 items-center gap-1 rounded-sm text-[0.8125rem] font-medium text-muted-foreground hover:text-foreground"
                onClick={() => {
                  const first = inGroup.find((pick) => !pick.top);
                  setOpened((current) => new Set(current).add(group));
                  // focus goes to the first trigger this shows (the button itself goes away)
                  requestAnimationFrame(() => first && document.querySelector<HTMLButtonElement>(`[aria-labelledby="${CSS.escape(`${ids}-${first.kind}`)}"]`)?.focus());
                }}
              >
                <ChevronDown aria-hidden="true" className="size-3.5" />
                {hidden} more<span className="sr-only"> in {group}</span>
              </button>
            )}
          </div>
        );
      })}
      <p role="status" className={`text-sm [overflow-wrap:anywhere] ${said.startsWith("The workflow was not") ? "text-destructive" : ""}`}>
        {said}
      </p>
    </section>
  );
}
