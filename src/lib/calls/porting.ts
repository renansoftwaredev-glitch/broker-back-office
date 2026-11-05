// Task RXd-4 (spec rx-receptionist-spec.md §2 row F2, §5 item 10, §17): "Bring your own number", the porting checklist under Settings, Phone
// numbers. A person on the team files the port [A]; the checklist tracks it with the account holder. Pure, with no server imports: the page,
// the checklist and the actions share it. number_port_steps (supabase/migrations/20261104235935_number_porting.sql) holds the same keys
// (tests/unit/calls/porting.test.ts reads them there). The steps and their words are [A] (the brief's list, GHL-PARITY.md row F2's
// documents: the authorization form, a recent bill, the carrier PIN, the exact name and address); no vendor or carrier names, no dates.
export const PORT_STEPS = [
  {
    key: "forwarding",
    title: "Calls forward here first",
    detail: "The current carrier forwards this number to one of this business's numbers here, so calls work today, the receptionist's backup mode included. Nothing waits on the port.",
  },
  { key: "carrier", title: "The number and its current carrier", detail: "Check the number, and write the current carrier's name in the note." },
  {
    key: "bill_details",
    title: "Name and service address as on the bill",
    detail: "The account holder's name and the service address, exactly as the current carrier's bill shows them. A port with any difference can be turned down.",
  },
  { key: "bill", title: "A recent bill", detail: "A recent bill from the current carrier, kept by the person filing the port." },
  {
    key: "pin",
    title: "The account PIN or transfer PIN",
    detail: "The account holder gets it from the current carrier and gives it only to the person filing the port, who types it into the carrier's own form. Never write it here.",
  },
  { key: "authorization", title: "The authorization form, signed", detail: "Signed by the account holder, and kept by the person filing the port." },
  { key: "filed", title: "The port is filed", detail: "A person on the team files the port with the carrier. Mark it done on the day it is filed." },
  {
    key: "port_date",
    title: "The port date is confirmed",
    detail: "Ports usually take days to weeks, and the carrier sets the date. Write the date in the note once it is confirmed.",
  },
  { key: "test_calls", title: "Test calls pass on the new line", detail: "Calls in and calls out both work on the new line." },
  { key: "cancel", title: "Only then: cancel the old service", detail: "Cancel the old carrier's service now that calls work on the new line." },
] as const;

export type PortStep = (typeof PORT_STEPS)[number]["key"];
export const PORT_STEP_KEYS = PORT_STEPS.map((s) => s.key) as [PortStep, ...PortStep[]];

export const PORT_WORDS = {
  title: "Bring your own number",
  intro: "To move a number this business already has, work through these steps with the account holder. Calls forward here until the port is done.",
  never: "Never write a PIN, a tax ID, or a card or bank number here: they go only to the person filing the port, in the carrier's own form.",
  uploads: "The bill and the signed form stay with the person filing the port. Nothing is uploaded here.",
  noteHint: "Up to 300 characters. Any run of 4 or more digits is removed, so write dates like Nov 20 and times like 10 am.",
  locked: "Locked until test calls pass. Cancelling the old service first can lose the number for good.",
  numberLabel: "Number to bring",
  numberHint: "The number the business has now, like (813) 555-0142.",
  start: "Start the checklist",
  staff: "Owners and admins mark these steps.",
  formerMember: "a former team member",
} as const;

/** Whether the cancel step is locked: until "test calls pass" is marked (number_port_step_set refuses the same, PN003). */
export const cancelLocked = (done: ReadonlySet<PortStep>): boolean => !done.has("test_calls");
