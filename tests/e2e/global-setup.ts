import { mkdirSync, writeFileSync } from "node:fs";
import { deleteE2eAuthorizations } from "./helpers";
import { createMember, deleteStaleEmptyAgency, enrollTotp } from "./users";

// Creates the e2e owner (fresh random password and TOTP secret on every run) and saves the credentials
// to tests/e2e/.auth/totp.json (gitignored), together with the id of the agency when this run had to create it,
// so global-teardown.ts removes exactly what this setup added.
export default async function globalSetup() {
  deleteE2eAuthorizations(); // a crashed run's consents would block every client and agency delete (FR26), pgTAP's included
  await deleteStaleEmptyAgency(); // a second agency left by a crashed run would make createMember refuse
  const { email, password, createdAgencyId } = await createMember("e2e-owner@example.com");
  const totpSecret = await enrollTotp(email, password);
  mkdirSync("tests/e2e/.auth", { recursive: true });
  writeFileSync("tests/e2e/.auth/totp.json", JSON.stringify({ email, password, totpSecret, createdAgencyId }));
}
