// Grant writer Phase 4 final merge fix round 1 (review I-4, M-7; ruling M-g): the client's AI switches, all AI and the Grants job, as the four
// writer jobs' tests turn them off (written as the database owner; local database only).
import { superuserExec } from "../db";

export type AiSwitch = { off: string; on: string; code: string; words: string };
export const switchesOf = (clientId: number): AiSwitch[] => [
  { off: `insert into public.client_ai_off (client_id) values (${clientId})`, on: `delete from public.client_ai_off where client_id = ${clientId}`, code: "AI_OFF",
    words: "AI is off for this client. An owner or admin can turn it back on in Settings, AI." },
  { off: `insert into public.client_ai_jobs_off (client_id, job) values (${clientId}, 'grants')`, on: `delete from public.client_ai_jobs_off where client_id = ${clientId}`, code: "AI_JOB_OFF_GRANTS",
    words: 'The AI job "Grants" is off for this client. An owner or admin can turn it back on in Settings, AI.' },
];
/** Runs `act` while the switch is off, and turns it back on whatever happens. */
export async function whileOff<T>(s: AiSwitch, act: () => Promise<T>): Promise<T> {
  superuserExec(s.off);
  try {
    return await act();
  } finally {
    superuserExec(s.on);
  }
}
