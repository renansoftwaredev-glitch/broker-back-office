// An ITIN's nine digits (ruling FR9): area 9xx, group 50-65, 70-88, 90-92 or 94-99. The one rule for the sensitive-number check
// (sensitive.ts) and the vault's ITIN check (src/lib/vault/files.ts). Import-free, so the vault's browser code (the /d/ page) takes it
// without the number checks.
export const ITIN = /^9\d\d(?:5\d|6[0-5]|7\d|8[0-8]|9[0-2]|9[4-9])\d{4}$/;
