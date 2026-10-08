import { readFileSync } from "node:fs";
import { deleteAgency, deleteUserByEmail } from "./users";

// Removes what global-setup.ts added: the e2e owner, and the agency when setup created it (an agency that was there before the run
// stays). Each spec removes its own members and clients. Without this, "E2E Agency" stayed behind after every run.
export default async function globalTeardown() {
  let state: { email: string; createdAgencyId?: number | null };
  try {
    state = JSON.parse(readFileSync("tests/e2e/.auth/totp.json", "utf8"));
  } catch {
    return; // setup did not get as far as writing it, so there is nothing of this run to find
  }
  await deleteUserByEmail(state.email);
  if (state.createdAgencyId) await deleteAgency(state.createdAgencyId);
}
