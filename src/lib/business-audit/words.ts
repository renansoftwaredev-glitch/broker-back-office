// The audit screens' words for a check's state and why (Audit Task 8). Staff read them (Trifecta's own account), never a prospect. Pure.
import { jobOffCode } from "@/lib/ai/activity-words";

export type CheckStatus = "queued" | "running" | "done" | "skipped" | "failed" | "person";
export type StatusTone = "neutral" | "info" | "success" | "warning" | "danger";

export const CHECK_STATUS: Record<CheckStatus, { words: string; tone: StatusTone }> = {
  queued: { words: "Waiting to run", tone: "neutral" },
  running: { words: "Running", tone: "info" },
  done: { words: "Done", tone: "success" },
  skipped: { words: "Skipped", tone: "neutral" },
  failed: { words: "Could not run", tone: "danger" },
  person: { words: "Waiting on a person", tone: "warning" },
};

// A check's reason code in words (the worker's and the reader's codes, business_audit_start's skips); a code it does not know reads plainly.
const REASONS: Record<string, string> = {
  NO_PLACE: "No Google listing was chosen",
  LIVE: "Read from Google each time it is shown",
  DEMO: "Demo prospects call no outside service",
  NOT_SET_UP: "Not set up yet",
  NO_QUESTIONS: "The general checks have no questions to ask; choose an industry",
  NO_CITY: "No city was given for the questions",
  AI_CAP_REACHED: "This month's AI spending limit for the account is reached",
  AI_OFF: "AI is off for the account", // AIO-1 B3
  [jobOffCode("audit")]: 'The AI job "Business audit" is off for the account; an owner or admin can turn it back on in Settings, AI', // AIO-1 item 12
  AI_NO_TIME: "Too little time was left in this run; the next run asks again",
  OPTED_OUT: "The site is on the opt-out list",
  ROBOTS_DISALLOWED: "The site asks automated readers not to read this page",
  ROBOTS_UNREADABLE: "The site's rules for automated readers could not be read",
  READER_URL_REFUSED: "The address cannot be read",
  READER_ADDRESS_REFUSED: "The address points inside a private network",
  READER_PLATFORM_REFUSED: "The address is a social or listing page, not the business's own site",
  READER_TIMEOUT: "The site did not answer in time",
  READER_UNREACHABLE: "The site did not answer",
  READER_CERTIFICATE: "The site's security certificate is not valid",
  READER_NOT_HTML: "The address is not a web page",
  READER_REDIRECT_REFUSED: "The site sends readers to another site",
  READER_DEFERRED: "The site asks readers to wait too long between pages",
  CHECK_LOST: "The check stopped before it finished",
};

export function reasonWords(code: string | null): string | null {
  if (!code) return null;
  if (Object.hasOwn(REASONS, code)) return REASONS[code]!;
  const http = /^READER_HTTP_(\d{3})$/.exec(code);
  if (http) return `The site answered with an error (${http[1]})`;
  if (code.startsWith("SPEED_")) return code === "SPEED_HTTP_429" ? "Google's speed test was busy" : "Google's speed test did not answer";
  if (code.startsWith("AI_")) return code === "AI_HTTP_429" || code === "AI_HTTP_529" ? "The answer service was busy" : "The answer service did not answer";
  return "Something went wrong";
}

export const FINDING_KIND: Record<string, string> = { lack: "Gap", info: "Information", ok: "Good" };
