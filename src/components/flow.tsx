"use client";

import { Check, CircleAlert, Clock, Flag, Lock, Play, Redo2 } from "lucide-react";
import type { KeyboardEvent } from "react";
import { AddStep, aiNeedWords, CardError, cardId, childList, type ListRef, paramsOf, stepsWords, useBuilder } from "@/components/step-card";
import { ValueText } from "@/components/text-with-values";
import { StepIcon, stepToken, TriggerIcon } from "@/components/workflow-icons";
import { actionSpec, triggerSpec } from "@/lib/automation/catalog";
import { type WorkflowNode, walkNodes } from "@/lib/automation/definition";
import { stepLabel } from "@/lib/automation/describe";
import { type Lane, laneEnd, laneLabels, waitWords } from "@/lib/automation/flow";
import { formatCount } from "@/lib/format";

// The builder's flow (Task 95f, direction §2.3): the trigger card in brass, then the steps down one line as an ordered list, one-line cards
// (icon, name, sentence with its values as chips, 30-day count), waits as pills, a "+" on every gap, and a step that splits the line drawn
// as labelled lanes that join again below it. Each card is a button named "Step n: …" that opens its fields in the side panel. Alt+↑/↓
// on a focused card moves it within its list; focus stays on it.

type Node = WorkflowNode;

export const triggerCardId = (id: string) => `trigger-${id}`;

/** The trigger card: "Starts when" (or "Starts when any of these happens"), each trigger's sentence as a button that opens it in the panel. */
export function TriggerCard() {
  const { def, names, errors, selected, open, sheet, blank, choose } = useBuilder();
  const many = def.triggers.length > 1;
  // a blank draft (no steps, only "You start it", never chosen): the card asks what starts it and opens the trigger picker (Task 95m)
  if (blank) {
    const trigger = def.triggers[0]!;
    return (
      <section aria-labelledby="starts-title" className="flow-trigger" data-blank>
        <span aria-hidden="true" className="flow-tile">
          <TriggerIcon kind={trigger.kind} className="size-4" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 id="starts-title" className="text-xs font-semibold text-brand-strong">
            Starts when
          </h2>
          <button
            id={triggerCardId(trigger.id)}
            type="button"
            className="flow-trigger-pick"
            aria-label="Trigger 1: Choose what starts this workflow"
            aria-describedby={`${trigger.id}-says`}
            aria-haspopup={sheet ? "dialog" : undefined}
            onClick={() => choose(trigger.id)}
          >
            <span className="flex w-full items-start justify-between gap-3">
              <span className="flex min-w-0 flex-col">
                <span className="text-[0.9375rem] leading-5 font-semibold">Choose what starts this workflow</span>
                <span id={`${trigger.id}-says`} className="meta">
                  For now you start it yourself, from a contact&apos;s page or for a list of contacts.
                </span>
              </span>
              <span aria-hidden="true" className="shrink-0 text-sm font-medium">
                Choose
              </span>
            </span>
          </button>
        </div>
      </section>
    );
  }
  return (
    <section aria-labelledby="starts-title" className="flow-trigger">
      <span aria-hidden="true" className="flow-tile">
        <TriggerIcon kind={def.triggers[0]?.kind} className="size-4" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h2 id="starts-title" className="text-xs font-semibold text-brand-strong">
          {many ? "Starts when any of these happens" : "Starts when"}
        </h2>
        <ul className="flex flex-col gap-1">
          {def.triggers.map((trigger, i) => {
            const spec = triggerSpec(trigger.kind);
            const sentence = spec ? spec.describe(trigger.params, names) : "A trigger that is not available";
            const conditions = trigger.filter?.all.length ?? 0;
            const error = errors[trigger.id];
            const chosen = selected === trigger.id;
            return (
              <li key={trigger.id}>
                <button
                  id={triggerCardId(trigger.id)}
                  type="button"
                  className="flow-trigger-pick"
                  aria-label={`Trigger ${i + 1}: ${spec?.label ?? "Not available"}`}
                  aria-describedby={`${trigger.id}-says${error ? ` ${trigger.id}-error` : ""}`}
                  aria-expanded={chosen}
                  aria-controls={chosen ? "step-panel" : undefined}
                  aria-haspopup={sheet ? "dialog" : undefined}
                  data-error={error ? true : undefined}
                  onClick={() => open(trigger.id)}
                >
                  <span className="flex w-full items-start justify-between gap-3">
                    <span id={`${trigger.id}-says`} className="flex min-w-0 flex-col">
                      <span className="text-[0.9375rem] leading-5 font-semibold [overflow-wrap:anywhere]">{sentence}</span>
                      <span className="meta">{conditions ? `Only for contacts who match ${conditions} ${conditions === 1 ? "condition" : "conditions"}` : "For everyone"}</span>
                    </span>
                    <span aria-hidden="true" className="shrink-0 text-sm font-medium underline-offset-4">
                      Change
                    </span>
                  </span>
                  {error && (
                    <span id={`${trigger.id}-error`} className="flex items-start gap-1.5 text-sm text-destructive">
                      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                      {error}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

// The words under a step's name: an action's own sentence (values as they are stored, drawn as chips), else what the step does.
function sentence(node: Node, order: Node[], names: Parameters<NonNullable<ReturnType<typeof actionSpec>>["describe"]>[1], zone: Parameters<typeof waitWords>[1]): string {
  switch (node.type) {
    case "action": {
      const spec = actionSpec(node.kind);
      if (!spec) return "This step is not available any more.";
      // a message by its own words, whole (the card clamps it to two lines): the name above already says what kind it is
      const params = paramsOf(node.params);
      // a task by its whole title too (95-2 review m8): the card's clamp cuts it, never the sentence
      const words = spec.sends === "sms" ? params.body : spec.sends === "email" ? params.subject : node.kind === "create_task" ? params.title : undefined;
      if (typeof words === "string" && words.trim()) return `“${words.trim()}”${spec.sends === "sms" && params.email_fallback ? ", or an email when a text cannot go" : ""}`;
      const said = spec.describe(node.params, names);
      return said === spec.label ? "Not filled in yet" : said;
    }
    case "wait":
      return waitWords(node, zone);
    case "if_else":
      return `Checks ${node.branches.length} ${node.branches.length === 1 ? "path" : "paths"} in order, then everyone else`;
    case "split":
      return `Shares them out: ${node.paths.map((p, i) => `${p.label.trim() || `Path ${i + 1}`} ${p.percent}%`).join(", ")}`;
    case "go_to": {
      const at = order.findIndex((n) => n.id === node.target);
      return at < 0 ? "Choose the step to go back to" : `Goes back to Step ${at + 1}: ${stepLabel(order[at]!)}, at most ${node.max} ${node.max === 1 ? "time" : "times"}`;
    }
    case "exit":
      return "The run ends here";
    case "approval":
      return `Waits up to ${node.timeout_hours} hours for ${"role" in node.approver ? "an owner or admin" : "a team member"} to approve`;
  }
}

/** One list of steps: a "+" before each step and one at the end. `lane` names the lane it is drawn in ("No reply after 1 day"). */
export function FlowList({ list, nodes, label, lane }: { list: ListRef; nodes: Node[]; label: string; lane?: string }) {
  const where = (index: number) => {
    const at = index === 0 ? (lane ? "" : "at the start") : `after ${stepLabel(nodes[index - 1]!)}`;
    return [at, lane ? `in ${lane}` : ""].filter(Boolean).join(" ");
  };
  // the picker's line on where the step goes: "In “No reply after 1 day”, after Create a task."
  const place = (index: number) => {
    const before = nodes[index - 1];
    const after = nodes[index];
    const at = before ? `after ${stepLabel(before)}` : after ? `before ${stepLabel(after)}` : lane ? "" : "right after the trigger";
    const words = [lane ? `In “${lane}”` : "", at].filter(Boolean).join(", ");
    return `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;
  };
  return (
    <ol aria-label={label} className="flow-list">
      {nodes.map((node, index) => (
        <li key={node.id} className="flow-item">
          <span aria-hidden="true" className="flow-line" />
          <AddStep list={list} index={index} where={where(index)} place={place(index)} />
          <span aria-hidden="true" className="flow-line" />
          <FlowNode node={node} list={list} index={index} />
        </li>
      ))}
      <li className="flow-item">
        <span aria-hidden="true" className="flow-line" />
        <AddStep list={list} index={nodes.length} where={where(nodes.length)} place={place(nodes.length)} />
      </li>
    </ol>
  );
}

function FlowNode({ node, list, index }: { node: Node; list: ListRef; index: number }) {
  const builder = useBuilder();
  const order = walkNodes(builder.def).map((entry) => entry.node);
  const position = order.findIndex((n) => n.id === node.id) + 1;
  const label = stepLabel(node);
  const error = builder.errors[node.id];
  const chosen = builder.selected === node.id;
  const tally = builder.counts[node.id] ?? { reached: 0, held: 0, failed: 0 };
  const says = sentence(node, order, builder.names, builder.def.settings.timezone);
  // a test run's line for this step (Task 95j): what it would do, or that the test did not reach it
  const tested = builder.test ? (builder.test.said[node.id] ?? "Not reached in this test") : null;
  // Task 33: an AI step that will not run for this client says so on its card
  const aiNeed = node.type === "action" && actionSpec(node.kind)?.group === "AI" ? aiNeedWords(builder.ai) : null;
  const describedBy = [`${node.id}-says`, `${node.id}-count`, aiNeed ? `${node.id}-ai` : "", error ? `${node.id}-error` : "", tested ? `${node.id}-test` : ""].filter(Boolean).join(" ");
  const testLine = tested && (
    <span id={`${node.id}-test`} className="flow-test" data-missed={builder.test?.said[node.id] ? undefined : true} data-warn={builder.test?.warn[node.id]}>
      {builder.test?.warn[node.id] ? <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" /> : <Play aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />}
      <span className="line-clamp-3 min-w-0">{tested}</span>
    </span>
  );
  const keys = (event: KeyboardEvent) => {
    if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    builder.move(list, index, event.key === "ArrowUp" ? -1 : 1);
  };
  const button = {
    id: cardId(node.id),
    type: "button" as const,
    "aria-label": `Step ${position}: ${label}`,
    "aria-describedby": describedBy,
    "aria-expanded": chosen,
    "aria-controls": chosen ? "step-panel" : undefined,
    "aria-haspopup": builder.sheet ? ("dialog" as const) : undefined,
    "data-error": error ? true : undefined,
    onClick: () => builder.open(node.id),
    onKeyDown: keys,
  };
  const count = (
    <span id={`${node.id}-count`} className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">
      {formatCount(tally.reached)} reached
      {tally.failed > 0 && <span className="font-medium text-destructive"> · {formatCount(tally.failed)} failed</span>}
      <span className="sr-only"> in the last 30 days</span>
    </span>
  );
  const lanes = laneLabels(node);
  return (
    <>
      {node.type === "wait" ? (
        <div className="flex max-w-full flex-col items-center gap-1">
          <button {...button} className="flow-wait">
            <Clock aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <span id={`${node.id}-says`}>{says}</span>
            <span className="sr-only">{count}</span>
          </button>
          {testLine}
          <CardError id={`${node.id}-error`} message={error} />
        </div>
      ) : (
        <button {...button} className="flow-card">
          <span aria-hidden="true" className="flow-tile">
            <StepIcon token={stepToken(node)} className="size-4" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex items-baseline justify-between gap-3">
              <span className="text-[0.9375rem] leading-5 font-semibold [overflow-wrap:anywhere]">{label}</span>
              {count}
            </span>
            <span id={`${node.id}-says`} className="flow-says">
              <ValueText text={says} />
            </span>
            {aiNeed && (
              <span id={`${node.id}-ai`} className="flow-need">
                <Lock aria-hidden="true" className="size-3.5 shrink-0" />
                {aiNeed}
              </span>
            )}
            {testLine}
            {error && (
              <span id={`${node.id}-error`} className="mt-1 flex items-start gap-1.5 text-sm text-destructive">
                <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                {error}
              </span>
            )}
          </span>
        </button>
      )}
      {lanes.length > 0 && <Lanes node={node} lanes={lanes} />}
    </>
  );
}

// The lanes under a step, each a labelled group. A lane with no list of its own (`slot` null) is the line going on after the step ("They
// replied"). Every lane joins the line again below, except an approval's, whose end ends the run (Task 32).
function Lanes({ node, lanes }: { node: Node; lanes: Lane[] }) {
  const { splits, test, def } = useBuilder();
  const runs = node.type === "split" ? splits[node.id] : undefined;
  // the lane a test run took (Task 95j) says so
  const took = test && node.id in test.lane ? test.lane[node.id] : undefined;
  return (
    <>
      <span aria-hidden="true" className="flow-line" />
      <div className="flow-lanes-wrap">
        <div className="flow-lanes" data-n={lanes.length}>
          {lanes.map((lane, i) => {
            const nodes = lane.slot ? childList(node, lane.slot) : [];
            const inside = walkNodes({ nodes }).length;
            const path = node.type === "split" ? node.paths[i] : undefined;
            const taken = path && runs ? ` · ${formatCount(runs[path.id] ?? 0)} in 30 days` : "";
            const closes = node.type === "approval";
            // where a lane ends, as the engine runs it (laneEnd, 95-3 review I2)
            const last = nodes.at(-1);
            const back = last?.type === "go_to" ? walkNodes(def).findIndex(({ node: n }) => n.id === last.target) : -1;
            const end = laneEnd(def, nodes);
            const stops = end === "stop";
            return (
              <div
                key={lane.slot ?? "next"}
                role="group"
                aria-label={`${lane.label}${taken}, ${lane.slot ? stepsWords(inside) : "goes on to the next step"}`}
                className="flow-lane"
              >
                <span aria-hidden="true" className="flow-lane-label" data-tone={lane.tone}>
                  {lane.tone === "yes" ? <Check className="size-3.5" /> : lane.tone === "no" ? <Clock className="size-3.5" /> : null}
                  {lane.label}
                  {taken}
                </span>
                {took !== undefined && took === lane.slot && (
                  <p className="flow-test mt-1.5">
                    <Play aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                    Takes the {lane.label} lane
                  </p>
                )}
                {lane.slot ? <FlowList list={{ parent: node.id, slot: lane.slot }} nodes={nodes} label={`Steps of ${lane.label}`} lane={lane.label} /> : null}
                {last?.type === "go_to" && end === "back" && (
                  <>
                    <span aria-hidden="true" className="flow-line" />
                    <EndMarker
                      words={`${back >= 0 ? `Goes back to Step ${back + 1}` : "Goes back to an earlier step"}, up to ${last.max} ${last.max === 1 ? "time" : "times"}, then ${closes ? "stops" : "goes on"}`}
                      back
                    />
                  </>
                )}
                {stops ? (
                  <>
                    <span aria-hidden="true" className="flow-line" />
                    <EndMarker words="Stop here" />
                  </>
                ) : closes ? (
                  <>
                    <span aria-hidden="true" className="flow-line" />
                    <EndMarker />
                  </>
                ) : (
                  <span aria-hidden="true" className="flow-line flow-fill" />
                )}
              </div>
            );
          })}
        </div>
      </div>
      <span aria-hidden="true" className="flow-line" />
    </>
  );
}

/** Where a path stops: "End", "Stop here" (a lane that ends the run), or "Goes back to Step n" (`back`: a lane that jumps back). */
export function EndMarker({ words = "End", back = false }: { words?: string; back?: boolean }) {
  return (
    <p className="flow-end">
      {back ? <Redo2 aria-hidden="true" className="size-3.5" /> : <Flag aria-hidden="true" className="size-3.5" />}
      {words}
    </p>
  );
}
