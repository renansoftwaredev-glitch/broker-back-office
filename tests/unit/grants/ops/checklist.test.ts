import { describe, expect, it } from "vitest";
import { checklistCounts, checklistStatus, type PackageItemRow } from "@/lib/grants/ops/checklist";

// The seven cases below are the ones supabase/tests/grants_p5_checklist.test.sql builds as rows and reads with
// private.grant_package_item_status, so the TS status and the SQL status are checked on the same inputs (ruling T3-b: dates in the
// deadline's zone, YYYY-MM-DD).
const DEADLINE = "2027-03-15";
const TODAY = "2027-03-01";
const item = (over: Partial<PackageItemRow>): PackageItemRow => ({
  required: true,
  grant_document_id: null,
  accepted_at: null,
  waived_note: null,
  valid_until: null,
  request_open: false,
  ...over,
});
const attached = { grant_document_id: 11 };
const accepted = { ...attached, accepted_at: "2027-02-20T15:00:00Z" };

describe("checklistStatus (spec §5.3)", () => {
  it("missing: no document and no open request", () => {
    expect(checklistStatus(item({}), DEADLINE, TODAY)).toBe("missing");
  });

  it("requested: no document, the client link is open", () => {
    expect(checklistStatus(item({ request_open: true }), DEADLINE, TODAY)).toBe("requested");
  });

  it("received: a document is attached, not yet accepted", () => {
    expect(checklistStatus(item({ ...attached, request_open: true }), DEADLINE, TODAY)).toBe("received");
  });

  it("accepted: no valid_until, or valid through the deadline's date [A]", () => {
    expect(checklistStatus(item(accepted), DEADLINE, TODAY)).toBe("accepted");
    expect(checklistStatus(item({ ...accepted, valid_until: "2027-03-15" }), DEADLINE, TODAY)).toBe("accepted");
    expect(checklistStatus(item({ ...accepted, valid_until: "2027-06-30" }), DEADLINE, TODAY)).toBe("accepted");
  });

  it("expires_before_deadline: accepted, valid_until one day before the deadline", () => {
    expect(checklistStatus(item({ ...accepted, valid_until: "2027-03-14" }), DEADLINE, TODAY)).toBe("expires_before_deadline");
  });

  it("expired: valid_until has passed, even with no deadline, accepted or not (ruling T3-c)", () => {
    expect(checklistStatus(item({ ...accepted, valid_until: "2027-02-28" }), null, TODAY)).toBe("expired");
    expect(checklistStatus(item({ ...attached, valid_until: "2027-02-28" }), DEADLINE, TODAY)).toBe("expired");
    // valid through today is not expired yet
    expect(checklistStatus(item({ ...accepted, valid_until: TODAY }), null, TODAY)).toBe("accepted");
  });

  it("waived, whatever else the item has", () => {
    expect(checklistStatus(item({ waived_note: "The funder confirmed by email it is not needed." }), DEADLINE, TODAY)).toBe("waived");
    expect(checklistStatus(item({ ...accepted, valid_until: "2027-02-28", waived_note: "Not needed." }), DEADLINE, TODAY)).toBe("waived");
  });

  it("with no deadline an accepted document is accepted until it expires", () => {
    expect(checklistStatus(item({ ...accepted, valid_until: "2027-03-02" }), null, TODAY)).toBe("accepted");
  });
});

describe("checklistCounts", () => {
  it("counts required items only: ready is accepted or waived, missing is missing or requested, expiring is expiring or expired", () => {
    const items = [
      item({}), // missing
      item({ request_open: true }), // requested
      item(attached), // received
      item(accepted), // accepted
      item({ ...accepted, valid_until: "2027-03-14" }), // expires before the deadline
      item({ ...accepted, valid_until: "2027-02-01" }), // expired
      item({ waived_note: "The funder does not need this from us." }), // waived
      item({ required: false }), // optional: not counted
      item({ ...accepted, required: false }), // optional: not counted
    ];
    expect(checklistCounts(items, DEADLINE, TODAY)).toEqual({ required: 7, ready: 2, missing: 2, expiring: 2 });
  });

  it("an empty checklist counts nothing", () => {
    expect(checklistCounts([], null, TODAY)).toEqual({ required: 0, ready: 0, missing: 0, expiring: 0 });
  });
});
