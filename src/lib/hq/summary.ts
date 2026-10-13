import { type FundingFile, stuckReasons } from "@/lib/funding/hq";
import { clientFlags, type FlagInput, type FlagKey, isBillingStatus } from "@/lib/hq/flags";

// One row of public.agency_hq_summary(), typed by hand: the generated type marks every column non-null, but the billing columns are null
// for staff and for a client without a billing record, and the lead, overdue and sync dates are null when there is nothing to date.
export type HqRow = FlagInput & {
  client_id: number;
  name: string;
  pack_key: string | null;
  pack_version: number | null;
  timezone: string;
  today: string;
  leads_7d: number;
  leads_week: number;
  open_value_cents: number;
  won_month_cents: number;
  // the net collected in the client's local month (Task 24); null where the viewer may not read a funding or credit-repair client's money
  collected_month_cents: number | null;
  overdue_tasks: number;
  monthly_fee_cents: number | null;
};

// A row as the database sends it: billing_status is a plain string, or null without a billing record. agency_hq_summary has no
// funding_stuck: loadHq counts it from funding_files() (withFundingStuck).
export type RawHqRow = Omit<HqRow, "billing_status" | "funding_stuck"> & { billing_status: string | null };

// The rows as HqRow, with no stuck funding files yet. A billing status this code does not know is read as no billing record, so it
// grants nothing and fires no flag.
export const toHqRows = (raw: RawHqRow[]): HqRow[] =>
  raw.map((row) => ({
    ...row,
    funding_stuck: 0,
    billing_status: row.billing_status !== null && isBillingStatus(row.billing_status) ? row.billing_status : null,
  }));

// Whether a funding file is stuck. As flagsOf below: a file whose dates or time zone cannot be read (a RangeError) is not counted and
// is logged by error name only, so one bad row cannot take down the page every sign-in lands on.
function isStuck(file: FundingFile, now: Date): boolean {
  try {
    return stuckReasons(file, now).length > 0;
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    console.error("could not judge a funding file on the HQ page", { code: error.name }); // the name only: the message holds the bad value
    return false;
  }
}

// Each row with its client's count of stuck funding files (Funding Task 29, FC46), from one funding_files() call for every client.
export function withFundingStuck(rows: HqRow[], files: FundingFile[], now: Date): HqRow[] {
  const stuck = new Map<number, number>();
  for (const file of files) if (isStuck(file, now)) stuck.set(file.client_id, (stuck.get(file.client_id) ?? 0) + 1);
  return rows.map((row) => ({ ...row, funding_stuck: stuck.get(row.client_id) ?? 0 }));
}

// Ids of the clients whose billing columns the viewer may see: those of an agency where `canManage` says so. A client missing from
// `clients` is not in the set. (The database already sends no billing columns for the others; this decides which cells say "not shown".)
export function billableClientIds(clients: { id: number; agency_id: number }[], canManage: (agencyId: number) => boolean): Set<number> {
  return new Set(clients.filter((client) => canManage(client.agency_id)).map((client) => client.id));
}

export type HqClient = HqRow & { flags: FlagKey[] };

// A client as the HQ page shows it: flagged, with its pack label and whether the viewer manages billing in its agency.
export type HqListClient = HqClient & { pack: string | null; billable: boolean };

// mrrCents and renewals are null when the viewer may not see money (staff).
export type HqTiles = { mrrCents: number | null; renewals: number | null; attention: number; wonCents: number; collectedCents: number; newLeads: number };

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const bills = (client: HqRow) => client.billing_status === "active" || client.billing_status === "past_due";

// The flags of one row. HQ is the page every sign-in lands on, so one row with a date that cannot be read (a RangeError from the date
// arithmetic) gets no flags and is logged by error name only, instead of taking the page down for everyone. Any other error is a bug and
// still throws.
function flagsOf(row: HqRow): FlagKey[] {
  try {
    return clientFlags(row, row.today);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    console.error("could not flag a client on the HQ page", { code: error.name }); // the name only: the message holds the bad value
    return [];
  }
}

// Flags each client against its own local date, sorts the most flagged first (then by name, then id), and totals the tiles.
export function summarizeHq(rows: HqRow[], money: boolean): { clients: HqClient[]; tiles: HqTiles } {
  const clients = rows
    .map((row) => ({ ...row, flags: flagsOf(row) }))
    .sort((a, b) => b.flags.length - a.flags.length || a.name.localeCompare(b.name, "en") || a.client_id - b.client_id);
  return {
    clients,
    tiles: {
      // Only active and past_due clients pay; a client with no billing row has a null fee and adds nothing.
      mrrCents: money ? sum(clients.filter(bills).map((client) => client.monthly_fee_cents ?? 0)) : null,
      renewals: money ? clients.filter((client) => client.flags.includes("renewal_due")).length : null,
      attention: clients.filter((client) => client.flags.length > 0).length,
      wonCents: sum(clients.map((client) => client.won_month_cents)),
      // the clients whose payments the viewer reads (EN10): a null is left out, never read as 0 collected
      collectedCents: sum(clients.map((client) => client.collected_month_cents ?? 0)),
      newLeads: sum(clients.map((client) => client.leads_week)),
    },
  };
}

// The ?show= filter on the HQ page.
const SHOWS = ["attention", "renewals", "billed"] as const;
export type HqShow = (typeof SHOWS)[number];

// A query-string value (the first one when it repeats) as a filter, or null when it is not one of the three words.
export function parseShow(raw: string | string[] | undefined): HqShow | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return SHOWS.find((show) => show === value) ?? null;
}

// The clients a filter keeps. The money filters (renewals, billed) keep everyone when the viewer may not see money: staff have no billing data.
export function filterHq<T extends HqClient>(clients: T[], show: HqShow | null, money: boolean): T[] {
  if (show === "attention") return clients.filter((client) => client.flags.length > 0);
  if (!money) return clients;
  if (show === "renewals") return clients.filter((client) => client.flags.includes("renewal_due"));
  if (show === "billed") return clients.filter(bills);
  return clients;
}
