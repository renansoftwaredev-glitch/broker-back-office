import { expect, test } from "vitest";
import { listTriggers } from "@/lib/automation/catalog";
import { newTriggerParams, searchTriggerPicks, TRIGGER_GROUPS, triggerPicks, triggerWorkflowName } from "@/lib/automation/trigger-picker";

// Task 95: "Build your own" lists every trigger of the catalog in plain words, by job, and finds one by any word people use for it.
test("every trigger of the catalog has a title, a sentence and a group, and nothing else is listed", () => {
  const picks = triggerPicks({ agencyOwn: true });
  expect(picks.map((p) => p.kind).sort()).toEqual(listTriggers().map((t) => t.kind).sort());
  for (const pick of picks) {
    expect(TRIGGER_GROUPS).toContain(pick.group);
    expect(pick.title, pick.kind).toMatch(/^[A-Z]/);
    expect(pick.does, pick.kind).toMatch(/^[A-Z]/);
    // plain words: no codes, never the name of another CRM
    expect(`${pick.title} ${pick.does}`, pick.kind).not.toMatch(/\b[a-z]+_[a-z_]+\b|\b[a-z]+\.[a-z_]+\b|GHL|GoHighLevel|HighLevel/);
  }
  // in the order of the groups
  const groups = picks.map((p) => TRIGGER_GROUPS.indexOf(p.group));
  expect(groups).toEqual([...groups].sort((a, b) => a - b));
  expect(picks[0]).toMatchObject({ kind: "lead.received", title: "A new lead arrives" });
});

test("a search matches the title, the sentence, the group and the words people use, in any order", () => {
  const picks = triggerPicks({ agencyOwn: true });
  const kinds = (term: string) => searchTriggerPicks(picks, term).map((p) => p.kind);
  expect(kinds("reply")).toContain("message.replied");
  expect(kinds("sms")).toEqual(expect.arrayContaining(["message.replied", "a2p.status_changed"]));
  expect(kinds("stage")).toContain("opportunity.stage_entered");
  expect(kinds("DEAL  stage")).toEqual(["opportunity.stage_entered", "opportunity.stale"]);
  expect(kinds("Money")).toContain("invoice.overdue");
  expect(kinds("  ")).toHaveLength(picks.length);
  expect(kinds("zzz")).toEqual([]);
  expect(kinds("partner referral")).toEqual(["referral.received", "partner.commission_earned"]); // Task 94b, 94d
  expect(kinds("affiliate")).toEqual(["referral.received", "partner.commission_earned"]);
  expect(kinds("commission")).toEqual(["partner.commission_earned"]); // Task 94d
});

test("a workflow started from a trigger is named after it, and a schedule starts at 9:00 every day", () => {
  expect(triggerWorkflowName("lead.received")).toBe("When a new lead arrives");
  expect(triggerWorkflowName("message.replied")).toBe("When they reply");
  expect(triggerWorkflowName("schedule")).toBe("On a schedule");
  expect(triggerWorkflowName("manual")).toBe("Started by hand");
  expect(triggerWorkflowName("referral.received")).toBe("When a partner sends a referral");
  expect(triggerWorkflowName("partner.commission_earned")).toBe("When a partner earns a commission");
  expect(triggerWorkflowName("nothing.here")).toBe("New workflow");
  expect(newTriggerParams("schedule")).toEqual({ daily_at: "09:00" });
  expect(newTriggerParams("lead.received")).toEqual({});
});

// 95-1 review M4: the list is curated. The agency's billing trigger is offered only in the agency's own client, and each group shows its
// main triggers first (the rest behind "More"), with about a dozen in all.
test("the agency's billing trigger only for its own client, and a dozen or so main triggers shown first", () => {
  expect(triggerPicks().map((p) => p.kind)).not.toContain("agency.payment_failed");
  expect(triggerPicks({ agencyOwn: true }).map((p) => p.kind)).toContain("agency.payment_failed");
  const top = triggerPicks().filter((p) => p.top);
  expect(top.length).toBeGreaterThanOrEqual(10);
  expect(top.length).toBeLessThanOrEqual(16);
  for (const group of TRIGGER_GROUPS) expect(top.some((p) => p.group === group), group).toBe(true);
  expect(top.map((p) => p.kind)).toEqual(expect.arrayContaining(["lead.received", "message.replied", "appointment.booked", "schedule", "manual"]));
});
