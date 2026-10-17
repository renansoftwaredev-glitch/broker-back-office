import { expect, test } from "vitest";
import { triggerSpec } from "@/lib/automation/catalog";
import { deliveryWords, failureTitle, reasonText, stepLabel } from "@/lib/automation/describe";
import type { WorkflowNode } from "@/lib/automation/definition";
import { workflowNeeds } from "@/lib/automation/needs";
import { triggerPick } from "@/lib/automation/trigger-picker";
import { claimProblems } from "@/lib/funding/claims";

// Task 92-10b: every sentence the builder-words task wrote or changed passes the copy rules (claimProblems) and names no AI tool, texting
// provider or A2P. The words written in components (step-card.tsx, workflow-builder.tsx) are listed as they stand there.
const at = "2026-10-09T14:02:00Z";
const sms = { id: "n_sms00001", type: "action", kind: "send_sms", params: { body: "Hi" } };
const needs = workflowNeeds(
  { schema: 1, triggers: [{ id: "t_manual01", kind: "manual", params: {} }], nodes: [sms], settings: { subject: "contact" } } as never,
  { email: true, sms: false, a2p: "not_started", sending: { email_provider: "resend", sms_provider: "twilio" }, connected: new Set(), gaps: [], statusOnly: false } as never,
);
const WORDS = [
  ...["approval", "if_else", "split"].map((type) => stepLabel({ type } as WorkflowNode)),
  ...["send_sms", "send_email", "signing.send"].map((kind) => stepLabel({ type: "action", kind } as WorkflowNode)),
  ...needs,
  reasonText("A2P_NOT_APPROVED"),
  triggerSpec("a2p.status_changed")!.label,
  triggerSpec("a2p.status_changed")!.describe({}),
  triggerPick("referral.received")!.does,
  triggerPick("partner.commission_earned")!.does,
  triggerSpec("partner.commission_earned")!.help!,
  deliveryWords(at, 202, "UTC", "in"),
  deliveryWords(at, 422, "UTC", "in"),
  deliveryWords(at, 500, "UTC", "in"),
  reasonText("TARGET_GONE"),
  reasonText("TARGET_DELETED"),
  failureTitle({ label: "Add to another workflow" }, "TARGET_GONE", {}, undefined),
  failureTitle({ label: "Add to another workflow" }, "TARGET_DELETED", {}, undefined, "Reminders"),
  triggerSpec("opportunity.stage_entered")!.describe({ pipeline_key: "sales", stage_key: "quote_sent", stage_kind: "won" }, { pipeline: () => undefined }),
  "Nothing to publish: no changes since version 1",
  "An owner or admin can change the plan.",
  "A pipeline this client does not have",
  "A stage this pipeline does not have",
  "A field this client does not have",
  "A choice that is not available",
  "Compared with",
  "Now, when this step runs",
  "A date",
];

test("every sentence this task wrote passes the copy rules and names no tool", () => {
  expect(needs).toEqual(["Set up texting for this client", "Texts wait until the texting registration is approved"]);
  for (const words of WORDS) {
    expect(claimProblems(words), words).toEqual([]);
    expect(words).not.toMatch(/\b(?:Claude|Anthropic|Twilio|Telnyx|A2P)\b|[a-z]+_[a-z_]+/);
  }
});

// Fix round 1 (N4): the picker's sentence says what "its" refers to
test("the partner triggers' picker sentences say whose texts and emails go to the business", () => {
  expect(triggerPick("referral.received")!.does).toMatch(/\. Texts and emails from this workflow go to that business, not the partner$/);
  expect(triggerPick("partner.commission_earned")!.does).toMatch(/\. Texts and emails from this workflow go to the referred business, not the partner$/);
  for (const kind of ["referral.received", "partner.commission_earned"]) expect(triggerPick(kind)!.does).not.toMatch(/\bIts\b/);
});
