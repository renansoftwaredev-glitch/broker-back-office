// Task AIO-1 Part A (B4): the words of the AI activity page (owners and admins), with no server imports. Plain words: no tool, model or
// vendor names. The door names are the run ledger's (public.ai_runs.door; src/lib/ai/run.ts aiRun).
import type { AiRunEnd } from "./step";

/** Each door's name in the ledger and on the AI activity page (owners and admins; plain words, no tool or vendor names). */
export const AI_DOORS = {
  workflow: "Workflow AI step",
  review_reply: "Review AI step",
  suggest: "Suggested reply",
  autopilot: "Auto-pilot",
  judge: "Auto-pilot second check", // AIO-1 Part B (B5): its own door, under the Auto-pilot job
  call_summary: "Call summary",
  receptionist: "Receptionist",
  demo_chat: "Demo line chat",
  statement: "Bank statement reading",
  audit_answers: "Business audit answers",
  outreach_draft: "Prospecting email",
  fact_check: "Prospecting fact check",
  reply_labels: "Prospecting reply sorting",
  site_facts: "Demo website reading",
  // the grant desk's model calls (grants Task 7, Phase 3 Tasks 23, 24 and 29), one door each, under the Grants job
  grant_documents: "Grant document reading",
  grant_research: "Grant funder research",
  grant_brief: "Grant strategy briefs",
  // Phase 4: the writer's model calls, one door each, under the Grants job
  grant_outline: "Grant application plans",
  grant_write: "Grant section drafts",
  grant_budget: "Grant budget proposals",
  grant_review: "Grant internal reviews",
} as const;
export type AiDoor = keyof typeof AI_DOORS;

// AIO-1 fix round 1, item 12 (Renan: "yes add a switch for each job"): the AI jobs an owner or admin turns on or off one by one on Settings,
// AI, each with one plain sentence; `shown` is which clients list it (every client, or only the account the job exists for). Auto-pilot's
// switch is ai_replies_set's own (client_ai_replies.auto_pilot), never a second one; every other job is on until it is turned off.
export const AI_JOBS = {
  suggest: { name: "Suggested replies", sentence: "Writes a reply for a person to check in Conversations, when they press Suggest reply or when a text comes in.", shown: "every" },
  autopilot: { name: "Auto-pilot", sentence: "Answers texts as the business during business hours, and hands a conversation to a person when it should.", shown: "every" },
  receptionist: { name: "Receptionist", sentence: "Answers calls on the receptionist's numbers, finds and books times, and sends the texts it offers on a call.", shown: "every" },
  call_summary: { name: "Call summaries", sentence: "Writes a three-line summary of each recorded call and voicemail for the team.", shown: "every" },
  workflow: { name: "Workflow AI steps", sentence: "Sorts, drafts and summarizes in workflow AI steps that do not read a review.", shown: "every" },
  review_replies: { name: "Review replies", sentence: "Sorts reviews and drafts their replies in workflow AI steps, for a person to approve before anything is posted.", shown: "every" },
  statement: { name: "Bank statement reading", sentence: "Reads a deal's uploaded bank statements for its review.", shown: "funding" },
  audit: { name: "Business audit", sentence: "Asks the industry's questions the way a customer would, to see whether an audited business is named.", shown: "audits" },
  outreach: { name: "Outreach checks", sentence: "Writes prospecting emails, checks each one against its facts, and sorts the replies.", shown: "prospecting" },
  demo_line: { name: "Demo line", sentence: "Answers a prospect's typed demo and reads their website for the setup form.", shown: "demo" },
  grants: { name: "Grants", sentence: "Reads a customer's grant documents and funders' official documents, drafts strategy briefs, application text and budgets, and reviews that text, for staff to check.", shown: "funding" },
} as const satisfies Record<string, { name: string; sentence: string; shown: "every" | "funding" | "audits" | "prospecting" | "demo" }>;
export type AiJob = keyof typeof AI_JOBS;

/** Each door's one job (a door that names none is refused by ai_run_begin: fail closed). */
export const AI_DOOR_JOBS: Record<AiDoor, AiJob> = {
  workflow: "workflow",
  review_reply: "review_replies",
  suggest: "suggest",
  autopilot: "autopilot",
  judge: "autopilot",
  call_summary: "call_summary",
  receptionist: "receptionist",
  demo_chat: "demo_line",
  statement: "statement",
  audit_answers: "audit",
  outreach_draft: "outreach",
  fact_check: "outreach",
  reply_labels: "outreach",
  site_facts: "demo_line",
  grant_documents: "grants",
  grant_research: "grants",
  grant_brief: "grants",
  grant_outline: "grants", // Phase 4
  grant_write: "grants",
  grant_budget: "grants",
  grant_review: "grants",
};

/** A job off is its own code (ai_run_begin's AI002 as the door's AiError, aiBlocked's early answer), so the words can name the job. */
export type AiJobOffCode = `AI_JOB_OFF_${Uppercase<AiJob>}`;
export const jobOffCode = (job: AiJob): AiJobOffCode => `AI_JOB_OFF_${job.toUpperCase()}` as AiJobOffCode;
export const jobOffWords = (job: AiJob): string =>
  `The AI job "${AI_JOBS[job].name}" is off for this client. An owner or admin can turn it back on in Settings, AI.`;
/** Every job-off code in words, for the maps that turn a code into words (CODE_MESSAGES, a workflow's reasons, a call's summary). */
export const JOB_OFF_WORDS: Record<AiJobOffCode, string> = Object.fromEntries(
  (Object.keys(AI_JOBS) as AiJob[]).map((job) => [jobOffCode(job), jobOffWords(job)]),
) as Record<AiJobOffCode, string>;
/** All AI off for the client (AI001): CODE_MESSAGES' words, here so a client component can show them too (FR-5 fix round 1, F-6). */
export const AI_OFF_WORDS = "AI is off for this client. An owner or admin can turn it back on in Settings, AI.";
/** AI off for the client, or one of its jobs off. */
export const aiOffCode = (code: string): boolean => code === "AI_OFF" || code.startsWith("AI_JOB_OFF_");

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
  NO_RESULT: "No result came back", // AIO-1 fix round 1 (review L1): closed by the sweep 30 minutes after it began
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
