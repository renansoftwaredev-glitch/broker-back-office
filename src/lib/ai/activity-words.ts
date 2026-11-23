// Task AIO-1 Part A (B4): the words of the AI activity page (owners and admins), with no server imports. Plain words: no tool, model or
// vendor names. The door names are the run ledger's (public.ai_runs.door; src/lib/ai/run.ts aiRun).
import type { AiRunEnd } from "./step";

/** Each door's name in the ledger and on the AI activity page (owners and admins; plain words, no tool or vendor names). */
export const AI_DOORS = {
  workflow: "Workflow AI step",
  suggest: "Suggested reply",
  autopilot: "Auto-pilot",
  call_summary: "Call summary",
  receptionist: "Receptionist",
  demo_chat: "Demo line chat",
  statement: "Bank statement reading",
  audit_answers: "Business audit answers",
  outreach_draft: "Prospecting email",
  fact_check: "Prospecting fact check",
  reply_labels: "Prospecting reply sorting",
  site_facts: "Demo website reading",
} as const;
export type AiDoor = keyof typeof AI_DOORS;

export const AI_RUN_STATUS_WORDS: Record<AiRunEnd["status"], string> = {
  ok: "Worked",
  refused: "Refused",
  error: "Failed",
  timeout: "Timed out",
  cancelled: "Cancelled",
};

// A failed call's code in plain words; anything else is "Service error"
export const AI_RUN_CODE_WORDS: Record<string, string> = {
  AI_OFF: "AI was off",
  AI_REFUSED: "Declined to answer",
  AI_BAD_OUTPUT: "Unusable answer",
  AI_AMOUNT: "Named an amount, so not used",
  AI_NO_ANSWER: "No answer",
  AI_NOT_CONFIGURED: "Not set up",
  AI_HTTP_429: "Too busy, tried later",
  AI_HTTP_529: "Too busy, tried later",
  UNEXPECTED: "Something went wrong",
};
export const runCodeWords = (code: string | null): string => (code === null ? "" : (AI_RUN_CODE_WORDS[code] ?? "Service error"));
