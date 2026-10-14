import { parseCounts, parseCursor } from "./cursor";

// How the Sync screen words a sync job, from the columns of sync_jobs.

const DIRECTIONS: Record<string, string> = { export: "Export to GoHighLevel", import: "Import from GoHighLevel" };
const MODES: Record<string, string> = { contacts_only: "Contacts only", full: "Full" };
const STATUSES: Record<string, string> = { queued: "Queued", running: "Running", done: "Done", failed: "Failed", cancelled: "Cancelled" };
const PHASES: Record<string, string> = {
  fields: "Fields",
  pipelines: "Pipelines",
  contacts: "Contacts",
  opportunities: "Deals",
  tasks: "Tasks",
  notes: "Notes",
  tasks_notes: "Tasks and notes",
};

// A value the screen does not know is shown as it is.
export const directionLabel = (direction: string) => DIRECTIONS[direction] ?? direction;
export const modeLabel = (mode: string) => MODES[mode] ?? mode;
export const statusLabel = (status: string) => STATUSES[status] ?? status;
const phaseName = (phase: string) => PHASES[phase] ?? phase;

/** Where the job is: the phase of its cursor. A job that failed or was cancelled shows where it stopped. */
export function phaseLabel(cursor: unknown, status: string): string {
  const at = parseCursor(cursor);
  if (!at) return "Not started";
  if (at.phase === "done") return "Finished";
  return status === "failed" || status === "cancelled" ? `Stopped in ${phaseName(at.phase).toLowerCase()}` : phaseName(at.phase);
}

/** One line per phase that started, in the order it ran: what happened to its records. */
export function countsSummary(raw: unknown): { phase: string; text: string }[] {
  return Object.entries(parseCounts(raw)).map(([phase, c]) => {
    const parts = [
      c.created && `${c.created} created`,
      c.updated && `${c.updated} updated`,
      c.mapped && `${c.mapped} matched`,
      c.skipped && `${c.skipped} skipped`,
      c.failed && `${c.failed} failed`,
    ].filter(Boolean);
    return { phase: phaseName(phase), text: parts.join(", ") || "nothing to do" };
  });
}
