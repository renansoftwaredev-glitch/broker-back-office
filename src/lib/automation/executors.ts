// The outside steps that send no customer message (webhooks, payments, calendar events): one executor per action kind, called between
// engine_begin and engine_finish (step.ts), which handle the lost-outcome table and the failure classes. Messages go through step.ts's own
// send path (the gate, the copy checks and the recipient the gate checked).
import "server-only";
import { sendWebhook } from "@/lib/connectors/webhooks/send";
import type { WorkflowNode } from "./definition";
import type { StepContext } from "./step";

export type ActionNode = Extract<WorkflowNode, { type: "action" }>;

// `node.params` are the action's parsed params. `key` is the step key, `${run.id}:${node.id}:${run.visit_no}`: the same on every attempt of
// one step, so a resend carries the same id (same_id_resend) or idempotency key (idempotent_key). Throws ProviderError on failure.
export type Executor = (ctx: StepContext, node: ActionNode, key: string) => Promise<{ status: "done"; providerRef?: string; vars?: Record<string, string> }>;

// One line per connector task.
export const EXECUTORS: Record<string, Executor> = {
  "webhook.send": sendWebhook, // Task 12
};

export const executorFor = (kind: string): Executor | undefined => (Object.hasOwn(EXECUTORS, kind) ? EXECUTORS[kind] : undefined);
