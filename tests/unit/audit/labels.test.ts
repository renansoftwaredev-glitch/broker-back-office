import { expect, test } from "vitest";
import { AUDIT_LABELS, aboutWords, auditDay, auditLabel, auditPlace, auditTime, isClientRow, objectWords, SETTINGS_ACTION } from "@/lib/audit/labels";

// Every action code the database writes today: the team functions, ghl_connection_save, the settings trigger on its six tables, the
// agency_offer trigger (insert and update only), the client_grants trigger and vault_legal_hold_set, and later features' triggers and
// functions (authorizations, tradelines, incidents, lender status, the money audit trigger: money.*, and the engine workflow and run
// functions: workflow.*, runs.*), and plans and entitlements' client_plan_set (plan.assigned, plan.addon_added, plan.addon_removed,
// plan.ai_tier_set), client_internal_set (plan.internal_set) and the launch backfill (plan.assigned, written with no actor).
const CODES = [
  "member.invited", "member.role_changed", "member.assignments_changed", "member.removed", "ghl.connection_saved",
  "client.created", "client.updated", "client.deleted", "client.delete", "client.restore", "client.files_removed",
  ...["field_definitions", "pipelines", "pipeline_stages", "locations", "client_billing", "client_closed_days", "messaging_settings", "signing_templates", "signing_fields", "scoring_rules"].flatMap((table) =>
    ["insert", "update", "delete"].map((op) => `settings.${table}.${op}`),
  ),
  "settings.agency_offer.insert", "settings.agency_offer.update",
  "grant.added", "grant.removed",
  "vault.legal_hold",
  "authorization_text.published", "authorization.granted", "authorization.revoked",
  "tradeline.removed", "tradeline_report.removed",
  "security_incident.created", "security_incident.updated", "security_incident.deleted",
  "lender.status_changed",
  "deadline.marked_done", "deadline.skipped", "deadline.unskipped",
  "money.deal_fees.update", "money.commissions.update", "money.commission_events.insert",
  "money.lender_commission_rules.insert", "money.lender_commission_rules.update", "money.lender_commission_rules.delete",
  "money.client_fee_defaults.insert", "money.client_fee_defaults.update", "money.client_fee_defaults.delete", "money.deal_fees.insert",
  "workflow.published", "workflow.enabled", "workflow.disabled", "workflow.runs_moved", "workflow.deleted", "workflow.restored",
  "workflow.bulk_started", "workflow.bulk_cancelled",
  "runs.retried", "runs.skipped", "runs.removed", "runs.started",
  "webhook.created", "webhook.updated", "webhook.rotated", "webhook.deleted",
  "connection.connected", "connection.disconnected", "messaging.number_bought", "messaging.ghl_a2p_confirmed", "contact.dnd_on", "contact.dnd_off",
  "plan.assigned", "plan.addon_added", "plan.addon_removed", "plan.ai_tier_set", "plan.internal_set",
  // Documents & Contracts (engine Tasks 84a, 84b and 85a)
  "signing.sent", "signing.signed", "signing.link_renewed", "signing.tamper_detected", "signing.voided", "signing.declined", "signing.in_person_started",
  // hand-off and bulk send (Task 87)
  "signing.handed_off", "signing.signer_replaced", "signing.bulk_started", "signing.bulk_paused", "signing.bulk_resumed",
  // the partner portal (Task 94a)
  "partner.program_saved", "partner.added", "partner.updated", "partner.user_updated", "partner.paused", "partner.resumed", "partner.link_sent",
  // partner referrals (Task 94b)
  "partner.claim_approved", "partner.claim_declined",
  // partner agreement and W-9 (Task 94c)
  "partner.documents_set", "partner.document_sent", "partner.tin_saved", "partner.commission_set",
  // partner commissions and payouts (Task 94d): the money audit trigger on their three tables
  ...["commission_rules", "commission_lines", "payouts"].flatMap((table) => ["insert", "update", "delete"].map((op) => `money.${table}.${op}`)),
  // invoice money (Task 34b): the money audit trigger on invoices (insert, update), coupons and saved items
  "money.invoices.insert", "money.invoices.update",
  ...["coupons", "invoice_items"].flatMap((table) => ["insert", "update", "delete"].map((op) => `money.${table}.${op}`)),
  // payment plans and repeating invoices (Task 35): invoice_installments_make, and the money audit trigger on recurring_invoices
  "invoice.split",
  "estimate.accepted", "estimate.declined", // Task 36
  ...["insert", "update", "delete"].map((op) => `money.recurring_invoices.${op}`),
  "conversation.exported", // Task R4a-3: Export conversation (CSV), the conversation id and the row count only
  "messaging.calls_abroad_on", "messaging.calls_abroad_off", // Task C174 (C169): calls_abroad_set, owners only
  // Settings → Calendars (Task R5a-2): the settings trigger on four tables, calendar_members_set and calendar_archive
  ...["calendars", "services", "availability_schedules", "availability_overrides"].flatMap((table) => ["insert", "update", "delete"].map((op) => `settings.${table}.${op}`)),
  "settings.calendar_members.update", "calendar.turned_off", "calendar.turned_on",
  "appointment.recorded", // Task R5a-3 fix round 1: appointment_record (a past visit)
  ...["insert", "update", "delete"].map((op) => `settings.calendar_groups.${op}`), // Task R5c-1: the settings trigger on calendar_groups
  "appointment.reassigned", // Task R5c-1 fix round 1: appointment_reassign (who had it, who has it; for Assign anyway, the reason and the rule)
  "business_audit.deleted", "audit_optout.added", "audit_optout.removed", // Audit Task 3: business_audit_delete and business_audit_optout_set
  "grant_workspace.create", "grant_workspace.staff", "grant_workspace.archive", // grants Task 1: the grant_workspace_* functions
  "grant_workspace.contact", "grant_workspace.unarchive", // grants Task 9
  "grant_document.link", "grant_document.upload", "grant_document.read_unscanned", "grant_settings.save", // grants Task 2
  "grant_fact.add", "grant_fact.confirm", "grant_fact.reject", "grant_fact.edit", "grant_fact.extract", "grant_fact.expire", // grants Task 3
  "grant_fact.judge", // grants Task 23b (T23-e): a staff judgement of an other rule
  "grant_retention.policy_save", "grant_retention.assign", "grant_document.dispose", // grants Task 4
  "grant_document.extract", // grants Task 7: grant_extraction_status
  "grant_document.retry", // grants Task 11: grant_document_retry
  "grant_document.remove", // grants Task 11 fix round 1: a link's removal (private.grant_document_removed)
  "grant_opportunity.add", "grant_opportunity.review", "grant_requirement.add", "grant_requirement.decide", // grants Task 13
  "grant_requirement_review.save", "grant_requirement_review.approve",
  "grant_application.start", "grant_application.withdraw", // grants Task 20
  "grant_requirement_review.reopen", // grants Task 22 fix round 1 (C-1): grant_requirement_decide's rejection reopens the grant's review
  // Phase 5 (agency operations, spec §8): every Phase 5 writer's action, added in Task 1
  "grant_application.lead_set", "grant_application.outside_move", "grant_milestone.add", "grant_milestone.plan",
  "grant_package_item.add", "grant_package_item.set", "grant_package_item.accept", "grant_package_item.waive", "grant_package_item.request", "grant_package_item.import",
  "grant_version.begin", "grant_version.fingerprint", "grant_version.internal_approve", "grant_version.withdraw",
  "grant_client_approval.record", "grant_client_approval.revoke", "grant_submission.record", "grant_funder_event.record",
  "grant_outcome.record", "grant_outcome.correct", "grant_closeout.record",
  "grant_client_approval.send", // Task 8 fix round 1: grant_approval_request_link
  "grant_source.register", "grant_source.approve", // grants Phase 3 Task 3: the platform owner's source registry
  "grant_knowledge.add", "grant_knowledge.review", "grant_knowledge.exclude", "grant_knowledge.revoke", // grants Phase 3 Task 5: the knowledge store
  "grant_knowledge.playbook_save", "grant_knowledge.unexclude",
  "grant_ai_rule.record", "grant_ai_rule.approve", "grant_ai_rule.supersede", // grants Phase 3 Task 15: AI-use rules
  "grant_profile_review.save", "grant_profile_review.approve", "grant_profile_item.add", "grant_profile_item.remove", // grants Phase 3 Task 22
  "grant_brief.request", "grant_brief_claim.add", "grant_brief_claim.remove", // grants Phase 3 Task 29: strategy briefs
  "grant_application.stage_move", "grant_brief.submit", "grant_brief.approve", "grant_signoff.add", // grants Phase 3 Task 33: stage moves and sign-offs
  "grant_consent.record", "grant_consent.revoke", // grants Phase 3 Task 39: document consents
  // Phase 4 Task 3: grant_writer_input_take
  "grant_writing.input_take",
  // Phase 4 Task 4: grant_writing_start, grant_writing_stage_move
  "grant_writing.start", "grant_writing.stage_move",
  // Phase 4 Task 6: grant_plan_build, grant_plan_save, grant_plan_confirm, grant_plan_notes_request
  "grant_plan.build", "grant_plan.save", "grant_plan.confirm", "grant_plan.notes_request",
  // Phase 4 Task 9: grant_section_version_save, grant_writer_request_add, grant_writer_request_set
  "grant_section.save", "grant_section.revert", "grant_writer_request.add", "grant_writer_request.set",
  // Phase 4 Task 10: grant_section_write_request
  "grant_section.write_request",
  // Phase 4 Task 12: grant_writing_input_move, grant_section_rebase
  "grant_writing.input_move", "grant_section.rebase",
  // Phase 4 Task 14: grant_budget_new, grant_budget_line_save, grant_budget_line_remove, grant_budget_link_set, grant_budget_confirm
  "grant_budget.new", "grant_budget.line_save", "grant_budget.line_remove", "grant_budget.link_set", "grant_budget.confirm",
  // Phase 4 Task 15: grant_budget_proposal_request
  "grant_budget.proposal_request",
  // Phase 4 Task 17: grant_review_request, grant_finding_set, grant_finding_apply
  "grant_review.request", "grant_finding.set", "grant_finding.apply",
  // Phase 4 Task 22: grant_export_create, grant_export_downloaded; fix round 1 (M2): grant_export_tamper_detected
  "grant_export.create", "grant_export.download", "grant_export.tamper_detected",
  // Phase 4 Task 23: grant_writer_signoff_add, grant_writing_stage_move (the release to the client)
  "grant_writer_signoff.add", "grant_writing.release",
  // Phase 4 fix wave FW-d2: private.grant_section_version_write (a save that renumbers a section's sentences)
  "grant_budget.links_clear",
  "grant_settings.services_save", "grant_program.candidate_add", "grant_program.candidate_set", "grant_program.verify", // grants Phase 3 Task 43a
  "grant_program.retire",
  "grant_disclosure.record", "grant_disclosure.review", // grants Phase 3 Task 47: the client told this grant may pay for our services
  "grant_watched_page.add", // grants Phase 3 Task 49: a watched official page
  "grant_watched_page.set", // grants Phase 3 Task 48a: stopped, watched again or spaced out
];

test("every action code the database writes has a label in words, and no label is left over", () => {
  for (const code of CODES) expect(auditLabel(code), code).toMatch(/^[A-Z][a-z]+ [a-zA-Z' -]+$/);
  expect(Object.keys(AUDIT_LABELS).sort()).toEqual([...CODES].sort());
  expect(auditLabel("settings.pipelines.update")).toBe("Changed a pipeline");
  expect(auditLabel("grant_watched_page.set")).toBe("Changed the automatic checks of an official page"); // Task 48a
  expect(auditLabel("member.assignments_changed")).toBe("Changed client access");
  expect(auditLabel("settings.client_billing.update")).toBe("Changed billing");
  expect(auditLabel("settings.agency_offer.update")).toBe("Changed plans and prices");
  expect(auditLabel("grant.added")).toBe("Gave access");
  expect(auditLabel("signing.sent")).toBe("Sent a document for signature");
  expect(auditLabel("signing.signed")).toBe("Document signed");
  expect(auditLabel("signing.link_renewed")).toBe("Sent a signing link again");
  expect(auditLabel("signing.tamper_detected")).toBe("Signed file failed its check");
  expect(auditLabel("signing.voided")).toBe("Voided a signing request");
  expect(auditLabel("signing.declined")).toBe("Signer declined");
  expect(auditLabel("signing.in_person_started")).toBe("Started in-person signing");
  expect(auditLabel("signing.handed_off")).toBe("Signer handed a document to someone else"); // Task 87
  expect(auditLabel("signing.signer_replaced")).toBe("Replaced a signer");
  expect(auditLabel("signing.bulk_started")).toBe("Sent a template to many contacts");
  expect(auditLabel("settings.signing_templates.insert")).toBe("Added a signing template"); // Task 85b
  expect(auditLabel("settings.signing_templates.update")).toBe("Changed a signing template"); // its archive too
  expect(auditLabel("settings.signing_fields.delete")).toBe("Deleted a field of a signing template");
  expect(auditLabel("grant.removed")).toBe("Removed access");
  expect(auditLabel("money.payouts.insert")).toBe("Recorded a partner payout"); // Task 94d
  expect(auditLabel("money.commission_lines.insert")).toBe("Partner earned a commission");
  expect(auditLabel("vault.legal_hold")).toBe("Changed a legal hold");
  expect(auditLabel("authorization_text.published")).toBe("Published an authorization text");
  expect(auditLabel("authorization.granted")).toBe("Authorization given");
  expect(auditLabel("authorization.revoked")).toBe("Authorization revoked");
  expect(auditLabel("tradeline.removed")).toBe("Removed a tradeline");
  expect(auditLabel("tradeline_report.removed")).toBe("Removed a verified report");
  expect(auditLabel("security_incident.created")).toBe("Recorded a security incident");
  expect(auditLabel("lender.status_changed")).toBe("Changed a lender's status");
  expect(auditLabel("money.deal_fees.update")).toBe("Changed a fee");
  expect(auditLabel("money.deal_fees.insert")).toBe("Made a fee line"); // Task 36 fix round 1, I1
  expect(auditLabel("money.client_fee_defaults.delete")).toBe("Removed the default client fee");
  expect(auditLabel("money.commissions.update")).toBe("Changed a commission");
  expect(auditLabel("money.commission_events.insert")).toBe("Recorded a clawback or a return");
  expect(auditLabel("money.lender_commission_rules.insert")).toBe("Added a commission rule");
  expect(auditLabel("money.lender_commission_rules.update")).toBe("Changed a commission rule");
  expect(auditLabel("money.lender_commission_rules.delete")).toBe("Removed a commission rule");
  expect(auditLabel("workflow.published")).toBe("Published a workflow");
  expect(auditLabel("workflow.enabled")).toBe("Turned a workflow on");
  expect(auditLabel("workflow.disabled")).toBe("Turned a workflow off");
  expect(auditLabel("workflow.runs_moved")).toBe("Moved running contacts to the newest version");
  expect(auditLabel("workflow.deleted")).toBe("Deleted a workflow"); // engine Task 78
  expect(auditLabel("workflow.restored")).toBe("Restored a workflow");
  expect(auditLabel("workflow.bulk_started")).toBe("Added contacts to a workflow in bulk"); // engine Task 77 (Task 78 fix round 1, M1)
  expect(auditLabel("workflow.bulk_cancelled")).toBe("Cancelled the rest of a bulk add");
  expect(auditLabel("runs.retried")).toBe("Retried workflow runs");
  expect(auditLabel("runs.skipped")).toBe("Skipped a step of workflow runs");
  expect(auditLabel("runs.removed")).toBe("Removed contacts from a workflow");
  expect(auditLabel("runs.started")).toBe("Started a workflow by hand");
  // engine Task 15: webhook endpoints (webhook_endpoint_create, _rotate, the edit and delete triggers) and the engine's settings tables
  expect(auditLabel("webhook.created")).toBe("Added a webhook");
  expect(auditLabel("webhook.updated")).toBe("Changed a webhook");
  expect(auditLabel("webhook.rotated")).toBe("Made a new webhook secret");
  expect(auditLabel("webhook.deleted")).toBe("Deleted a webhook");
  expect(auditLabel("settings.client_closed_days.insert")).toBe("Added a closed day");
  expect(auditLabel("settings.messaging_settings.update")).toBe("Changed the sending rules");
  // Delete client (EN100): an owner moves a client to Deleted and back; the nightly purge (or no one else, EN101) removes one for good
  expect(auditLabel("client.delete")).toBe("Moved a client to Deleted");
  expect(auditLabel("client.restore")).toBe("Restored a client from Deleted");
  expect(auditLabel("client.deleted")).toBe("Removed a client for good");
  expect(auditLabel("business_audit.deleted")).toBe("Deleted an audit"); // Audit Task 3
  expect(auditLabel("audit_optout.added")).toBe("Added a site to the audit opt-out list");
});

test("plan actions read in words", () => {
  expect(auditLabel("plan.assigned")).toBe("Changed the plan");
  expect(auditLabel("plan.addon_added")).toBe("Added an add-on");
  expect(auditLabel("plan.addon_removed")).toBe("Removed an add-on");
  expect(auditLabel("plan.ai_tier_set")).toBe("Changed the AI add-on");
  expect(auditLabel("plan.internal_set")).toBe("Changed the own-account setting");
});

test("a code without a label never shows a dotted code (Task 98-4c), and the Settings area is settings, client, ghl and connection", () => {
  expect(auditLabel("grant.created")).toBe("Another change");
  expect(auditLabel("grant.created")).not.toContain(".");
  expect(CODES.filter((code) => SETTINGS_ACTION.test(code))).toHaveLength(57); // Task 85b: signing templates and their fields, 3 each; Task 71: scoring rules, 3; Task 92-11: client.files_removed; Task R5a-2: 4 calendar tables, 3 each, and a calendar's people; Task R5c-1: calendar groups, 3
  expect(SETTINGS_ACTION.test("connection.connected")).toBe(true); // engine Task 20: connecting Google (provider only)
  expect(auditLabel("connection.connected")).toBe("Connected an outside account");
  expect(SETTINGS_ACTION.test("member.removed")).toBe(false);
});

// Task 71 fix round 1 (M1): a scoring rule's change reads in words
test("scoring rule changes read in words", () => {
  expect(auditLabel("settings.scoring_rules.insert")).toBe("Added a scoring rule");
  expect(auditLabel("settings.scoring_rules.update")).toBe("Changed a scoring rule");
  expect(auditLabel("settings.scoring_rules.delete")).toBe("Deleted a scoring rule");
});

// Task 98-4c: the Audit log groups rows by UTC day, shows the time alone, and says what a row is about in words, with its page
test("days, times and what a row is about read in words", () => {
  const now = new Date("2026-10-17T22:00:00Z");
  expect(auditDay("2026-10-17T20:17:10Z", now)).toBe("Today, Oct 17, 2026");
  expect(auditDay("2026-10-16T23:59:00Z", now)).toBe("Yesterday, Oct 16, 2026");
  expect(auditDay("2026-10-14T01:00:00Z", now)).toBe("Wednesday, Oct 14, 2026");
  expect(auditDay("2026-10-18T00:30:00Z", new Date("2026-10-17T23:00:00Z"))).toBe("Sunday, Oct 18, 2026"); // a row ahead of the clock
  expect(auditTime("2026-10-17T20:17:10Z")).toBe("8:17 PM");
  expect(objectWords("deal_fees")).toBe("Fee line");
  expect(objectWords("messaging_settings")).toBe("Sending rules");
  expect(objectWords("calls_abroad")).toBe("Calls to other countries"); // Task C174 (C169)
  expect(auditLabel("messaging.calls_abroad_on")).toBe("Allowed calls to other countries");
  expect(auditLabel("messaging.calls_abroad_off")).toBe("Stopped calls to other countries");
  expect(objectWords("some_new_table")).toBe("Some new table");
  expect(objectWords(null)).toBe("");
  expect(objectWords("clients")).toBe("Client"); // the settings trigger names the table (fix round 1, M2)
  expect(isClientRow("clients")).toBe(true);
  expect(isClientRow("client")).toBe(true);
  expect(isClientRow("client_plans")).toBe(false);
  for (const words of ["workflow", "pipeline_stages", "client_plans", "webhook_endpoint", "signing_request"].map(objectWords)) expect(words).not.toMatch(/[_.]/);
  expect(auditPlace("pipeline_stages", 7)).toBe("/clients/7/settings/pipelines");
  expect(auditPlace("messaging_settings", 7)).toBe("/clients/7/settings/connections");
  expect(auditPlace("agency_offer", null)).toBeNull(); // broker P0 Task 3: its page is gone
  expect(auditPlace("pipeline_stages", null)).toBeNull(); // no client, no page
  expect(auditPlace("deal_fees", 7)).toBeNull();
});

// Task R5a-2: calendars, services, schedules and special dates read in words, and About names the record from the row itself
test("calendar settings read in words, and About names the calendar, service, schedule or date", () => {
  expect(auditLabel("settings.calendars.insert")).toBe("Added a calendar");
  expect(auditLabel("settings.calendars.delete")).toBe("Deleted a calendar");
  expect(auditLabel("calendar.turned_off")).toBe("Turned a calendar off");
  expect(auditLabel("calendar.turned_on")).toBe("Turned a calendar on");
  expect(auditLabel("settings.calendar_members.update")).toBe("Changed who takes a calendar's bookings");
  expect(auditLabel("settings.services.update")).toBe("Changed a service");
  expect(auditLabel("settings.availability_schedules.update")).toBe("Changed a schedule");
  expect(auditLabel("settings.availability_overrides.insert")).toBe("Added a special date");
  expect(aboutWords("calendars", [{ name: "Diagnostic visit", active: false }])).toBe("Calendar: Diagnostic visit");
  expect(aboutWords("availability_schedules", [{ name: "Dana Reyes's week", hours: "" }])).toBe("Schedule: Dana Reyes's week");
  expect(aboutWords("availability_overrides", [{ label: "Inventory", name: "not this" }])).toBe("Special date: Inventory");
  expect(aboutWords("availability_overrides", [{ label: null }])).toBe("Special date");
  expect(aboutWords("services", [])).toBe("Service");
  expect(aboutWords("pipelines", [{ name: "Sales" }])).toBe("Pipeline"); // only the calendar records name themselves
  expect(auditPlace("calendars", 7)).toBe("/clients/7/settings/calendars");
  expect(auditPlace("services", 7)).toBe("/clients/7/settings/calendars?tab=services");
  expect(auditPlace("availability_overrides", 7)).toBe("/clients/7/settings/calendars?tab=availability");
  // Task R5c-1: a group
  expect(auditLabel("settings.calendar_groups.insert")).toBe("Added a calendar group");
  expect(aboutWords("calendar_groups", [{ name: "Book with us" }])).toBe("Calendar group: Book with us");
  expect(auditPlace("calendar_groups", 7)).toBe("/clients/7/settings/calendars?tab=groups");
  expect(auditLabel("appointment.reassigned")).toBe("Reassigned an appointment");
});
