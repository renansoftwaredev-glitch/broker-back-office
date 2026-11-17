import type { PackageKind } from "./contract";

// Grant platform Phase 5 (spec §5.3): an application's document checklist. The status is computed, never stored; its SQL twin is
// private.grant_package_item_status (supabase/migrations/20261125000300_grants_ops_checklist.sql), and the unit and pgTAP tests check the
// same seven cases. Dates are YYYY-MM-DD in the deadline's zone (ruling T3-b): `deadline` is deadline_date of private.grant_ops_deadline
// (null when there is none), `today` is now's date in the deadline's zone (America/New_York when there is none).

export const PACKAGE_KINDS = ["attachment", "form", "letter", "registration", "budget", "narrative", "other"] as const satisfies readonly PackageKind[];

export type PackageStatus = "missing" | "requested" | "received" | "accepted" | "expires_before_deadline" | "expired" | "waived";

export type PackageItemRow = {
  required: boolean;
  grant_document_id: number | null;
  accepted_at: string | null;
  waived_note: string | null;
  valid_until: string | null; // the attached document's (grant_documents), YYYY-MM-DD
  request_open: boolean; // its request link is not turned off and has not expired
};

// A document is valid through its valid_until day [A]: equal to the deadline's date is accepted, a day before expires before it. A past
// valid_until is expired whether or not the document was accepted (ruling T3-c), so staff do not accept a lapsed file.
export function checklistStatus(item: PackageItemRow, deadline: string | null, today: string): PackageStatus {
  if (item.waived_note !== null) return "waived";
  if (item.grant_document_id === null) return item.request_open ? "requested" : "missing";
  if (item.valid_until !== null && item.valid_until < today) return "expired";
  if (item.accepted_at === null) return "received";
  if (deadline !== null && item.valid_until !== null && item.valid_until < deadline) return "expires_before_deadline";
  return "accepted";
}

// "N of M required items ready" (ruling T3-c): required items only; ready is accepted or waived, missing is missing or requested (nothing in
// hand), expiring is expiring before the deadline or expired.
export function checklistCounts(items: readonly PackageItemRow[], deadline: string | null, today: string) {
  const statuses = items.filter((i) => i.required).map((i) => checklistStatus(i, deadline, today));
  const count = (...of: PackageStatus[]) => statuses.filter((s) => of.includes(s)).length;
  return {
    required: statuses.length,
    ready: count("accepted", "waived"),
    missing: count("missing", "requested"),
    expiring: count("expires_before_deadline", "expired"),
  };
}
