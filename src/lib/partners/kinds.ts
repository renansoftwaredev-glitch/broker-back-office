// The kinds of partner and of program (Task 94a). Their own file, free of server code (Task QF-4): the partner forms run in the browser, and
// importing them from auth.ts brought node:crypto's browser stand-in, 442 KB with a start-up eval check the page's policy refuses.
export const PARTNER_KINDS = [
  ["iso", "ISO or broker"],
  ["accountant", "Accountant or bookkeeper"],
  ["agency", "Agency or consultant"],
  ["past_client", "Past client"],
  ["other", "Other"],
] as const;
export type PartnerKind = (typeof PARTNER_KINDS)[number][0];
export const kindWord = (kind: string) => PARTNER_KINDS.find(([k]) => k === kind)?.[1] ?? kind;

// Program types (EN182: funding only while credit repair is on hold; a setting so it can come back)
export const PROGRAM_KINDS = [["funding", "Business funding"]] as const;
