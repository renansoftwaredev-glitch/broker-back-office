import { humanize } from "@/lib/format";

// Every action the database writes to audit_log today, in plain words for the Audit log page: the team functions (member.*), the settings
// trigger (settings.<table>.<insert|update|delete> and client.*), the agency_offer trigger (settings.agency_offer.<insert|update>),
// ghl_connection_save (ghl.*), the client_grants trigger (grant.*), vault_legal_hold_set (vault.*), the authorization triggers
// (authorization_text.*, authorization.*), the tradeline removal trigger (tradeline.*, tradeline_report.*), the incident register's trigger
// (security_incident.*, read by owners only), lender_set_status (lender.*), the state deadline functions (deadline.*) and the money audit
// trigger on fees, commissions, commission events, commission rules and the default client fee (money.*), client_plan_set, client_internal_set and the launch backfill (plan.*), the
// engine's workflow and run functions (workflow.*, runs.*), its webhook endpoints (webhook.*), its connections (connection.*), its
// settings tables (closed days, sending rules) and Documents & Contracts (signing.*). A code without a label (a later feature's) reads "Another change", its code kept out of sight (Task 98-4c).
const SETTINGS = {
  field_definitions: "a custom field",
  pipelines: "a pipeline",
  pipeline_stages: "a stage",
  locations: "a location",
  client_billing: "billing",
  // the automation engine's settings tables (Tasks 3 and 5; edited on the Connections and Closed days pages, Task 15)
  client_closed_days: "a closed day",
  messaging_settings: "the sending rules",
  // Documents & Contracts templates (engine Task 85b): a template's create, change and archive, and its fields (M18)
  signing_templates: "a signing template",
  signing_fields: "a field of a signing template",
  // lead scoring (engine Task 71): a scoring rule's add, change and delete
  scoring_rules: "a scoring rule",
  // Settings → Calendars (Task R5a-2): the trigger on calendars, services and special dates; schedule_save and schedule_delete
  calendars: "a calendar",
  services: "a service",
  availability_schedules: "a schedule",
  availability_overrides: "a special date",
  calendar_groups: "a calendar group", // Task R5c-1 (D7)
} as const;
const VERBS = { insert: "Added", update: "Changed", delete: "Deleted" } as const;

export const AUDIT_LABELS: Record<string, string> = {
  "member.invited": "Invited a member",
  "member.role_changed": "Changed a role",
  "member.assignments_changed": "Changed client access",
  "member.removed": "Removed a member",
  "client.created": "Created a client",
  "client.updated": "Changed a client",
  "client.deleted": "Removed a client for good", // the client-purge job (EN100); no member deletes a client row (EN101)
  "client.delete": "Moved a client to Deleted", // client_delete and client_restore (EN100)
  "client.restore": "Restored a client from Deleted",
  "client.files_removed": "Removed a deleted client's files", // the daily vault run, once a purged client's last file is gone (Task 92-11)
  // the audit tool (Audit Task 3): business_audit_delete and business_audit_optout_set
  "business_audit.deleted": "Deleted an audit",
  "audit_optout.added": "Added a site to the audit opt-out list",
  "audit_optout.removed": "Removed a site from the audit opt-out list",
  "ghl.connection_saved": "Saved the GoHighLevel connection",
  "settings.agency_offer.insert": "Added plans and prices",
  "settings.agency_offer.update": "Changed plans and prices",
  "grant.added": "Gave access",
  "grant.removed": "Removed access",
  "vault.legal_hold": "Changed a legal hold",
  "authorization_text.published": "Published an authorization text",
  "authorization.granted": "Authorization given",
  "authorization.revoked": "Authorization revoked",
  "tradeline.removed": "Removed a tradeline",
  "tradeline_report.removed": "Removed a verified report",
  "security_incident.created": "Recorded a security incident",
  "security_incident.updated": "Changed a security incident",
  "security_incident.deleted": "Deleted a security incident",
  "lender.status_changed": "Changed a lender's status",
  // a funding client's state deadlines (Task 92-9, C25: state_deadline_done and state_deadline_skip; the state and kind only)
  "deadline.marked_done": "Marked a state deadline done",
  "deadline.skipped": "Said a state deadline does not apply",
  "deadline.unskipped": "Said a state deadline applies again",
  // the partner portal (Task 94a)
  "partner.program_saved": "Saved the partner program",
  "partner.added": "Added a partner",
  "partner.updated": "Changed a partner",
  "partner.user_updated": "Changed a partner's sign-in person",
  "partner.paused": "Paused a partner",
  "partner.resumed": "Resumed a partner",
  "partner.link_sent": "Sent a partner a sign-in link",
  "partner.claim_approved": "Gave a partner credit for a referral",
  "partner.claim_declined": "Gave a partner no credit for a referral",
  // partner agreement and W-9 (Task 94c): the taxpayer ID's kind only, never a digit
  "partner.documents_set": "Chose the partner documents",
  "partner.document_sent": "Sent a partner a document to sign",
  "partner.tin_saved": "Partner saved a taxpayer ID",
  "partner.commission_set": "Changed whether a partner earns commission",
  "money.deal_fees.insert": "Made a fee line",
  "money.deal_fees.update": "Changed a fee",
  "money.commissions.update": "Changed a commission",
  "money.commission_events.insert": "Recorded a clawback or a return",
  "money.lender_commission_rules.insert": "Added a commission rule",
  "money.lender_commission_rules.update": "Changed a commission rule",
  "money.lender_commission_rules.delete": "Removed a commission rule",
  "money.client_fee_defaults.insert": "Set the default client fee",
  "money.client_fee_defaults.update": "Changed the default client fee",
  "money.client_fee_defaults.delete": "Removed the default client fee",
  // partner commissions and payouts (Task 94d)
  "money.commission_rules.insert": "Set a partner commission rate",
  "money.commission_rules.update": "Changed a partner commission rate",
  "money.commission_rules.delete": "Removed a partner commission rate",
  "money.commission_lines.insert": "Partner earned a commission",
  "money.commission_lines.update": "Changed a partner commission line",
  "money.commission_lines.delete": "Removed a partner commission line",
  "money.payouts.insert": "Recorded a partner payout",
  "money.payouts.update": "Changed a partner payout",
  "money.payouts.delete": "Removed a partner payout",
  // invoice money (engine Task 34b): amounts and states, never a line's words
  "money.invoices.insert": "Made an invoice",
  "money.invoices.update": "Changed an invoice's amount or state",
  "money.coupons.insert": "Made a coupon",
  "money.coupons.update": "Changed a coupon",
  "money.coupons.delete": "Removed a coupon",
  "money.invoice_items.insert": "Saved an invoice item",
  "money.invoice_items.update": "Changed a saved invoice item",
  "money.invoice_items.delete": "Removed a saved invoice item",
  // payment plans and repeating invoices (engine Task 35)
  "invoice.split": "Split an invoice into payments",
  "estimate.accepted": "The customer accepted an estimate", // Task 36: by its link, so no member
  "estimate.declined": "The customer declined an estimate",
  "money.recurring_invoices.insert": "Set an invoice to repeat",
  "money.recurring_invoices.update": "Changed a repeating invoice",
  "money.recurring_invoices.delete": "Removed a repeating invoice",
  // Export conversation (CSV) in the inbox (Task R4a-3): the conversation id and the row count only
  "conversation.exported": "Exported a conversation",
  // Documents & Contracts (engine Tasks 84a and 84b): ids only
  "signing.sent": "Sent a document for signature",
  "signing.signed": "Document signed",
  "signing.link_renewed": "Sent a signing link again",
  "signing.tamper_detected": "Signed file failed its check",
  "signing.voided": "Voided a signing request",
  "signing.declined": "Signer declined",
  "signing.in_person_started": "Started in-person signing",
  // Task 87: hand-off and bulk send
  "signing.handed_off": "Signer handed a document to someone else",
  "signing.signer_replaced": "Replaced a signer",
  "signing.bulk_started": "Sent a template to many contacts",
  "signing.bulk_paused": "Paused sending a template to many contacts",
  "signing.bulk_resumed": "Resumed sending a template to many contacts",
  // the automation engine's workflow and run functions (engine Task 4)
  "workflow.published": "Published a workflow",
  "workflow.enabled": "Turned a workflow on",
  "workflow.disabled": "Turned a workflow off",
  "workflow.runs_moved": "Moved running contacts to the newest version",
  // delete and restore (engine Task 78)
  "workflow.deleted": "Deleted a workflow",
  "workflow.restored": "Restored a workflow",
  // adding contacts in bulk (engine Task 77)
  "workflow.bulk_started": "Added contacts to a workflow in bulk",
  "workflow.bulk_cancelled": "Cancelled the rest of a bulk add",
  "runs.retried": "Retried workflow runs",
  "runs.skipped": "Skipped a step of workflow runs",
  "runs.removed": "Removed contacts from a workflow",
  "runs.started": "Started a workflow by hand",
  // webhook endpoints (engine Tasks 11 and 15): ids and column names only, never an address or a secret
  "webhook.created": "Added a webhook",
  "webhook.updated": "Changed a webhook",
  "webhook.rotated": "Made a new webhook secret",
  "webhook.deleted": "Deleted a webhook",
  // connecting an outside account for a client (engine Task 20's trigger on connections: the provider only)
  "connection.connected": "Connected an outside account",
  // Disconnect on a connection card (connection_disconnect, built by Task 27 to Task 26's interface: the provider only)
  "connection.disconnected": "Disconnected an outside account",
  // a phone number bought in the app in the client's own Twilio account (Task 27: ids only)
  "messaging.number_bought": "Bought a phone number",
  // the owner's or admin's word that the client's own GoHighLevel location shows its approved texting campaign (Task 70: the answer only)
  "messaging.ghl_a2p_confirmed": "Confirmed the GoHighLevel texting registration",
  // a client's "Allow calls to other countries", by an owner (Task C174, C169: calls_abroad_set; the client's id only)
  "messaging.calls_abroad_on": "Allowed calls to other countries",
  "messaging.calls_abroad_off": "Stopped calls to other countries",
  // a contact's Do not disturb switch, by a member or a workflow (Task 28b: ids, the channel and the source only)
  "contact.dnd_on": "Turned Do not disturb on",
  "contact.dnd_off": "Turned Do not disturb off",
  "plan.assigned": "Changed the plan",
  "plan.addon_added": "Added an add-on",
  "plan.addon_removed": "Removed an add-on",
  "plan.ai_tier_set": "Changed the AI add-on",
  "plan.internal_set": "Changed the own-account setting",
  // Settings → Calendars (Task R5a-2): calendar_members_set (the people by user id, named on the Audit log page) and calendar_archive (the calendar's name)
  "settings.calendar_members.update": "Changed who takes a calendar's bookings",
  "calendar.turned_off": "Turned a calendar off",
  "calendar.turned_on": "Turned a calendar on",
  // Task R5a-3 fix round 1 (EN386 (1)): appointment_record
  "appointment.recorded": "Recorded a past visit",
  // Task R5c-1 fix round 1: appointment_reassign (who had it, who has it; for Assign anyway, the reason and the rule)
  "appointment.reassigned": "Reassigned an appointment",
  // grant workspaces (grants Task 1): grant_workspace_create, grant_workspace_staff_set (staff by user id) and grant_workspace_archive
  "grant_workspace.create": "Started a grant workspace",
  "grant_workspace.staff": "Changed who works on a grant workspace",
  "grant_workspace.archive": "Archived a grant workspace",
  // grants Task 9: grant_workspace_contact_set and grant_workspace_unarchive
  "grant_workspace.contact": "Changed a grant workspace's primary contact",
  "grant_workspace.unarchive": "Restored an archived grant workspace",
  // grant documents (grants Task 2): grant_document_link, the upload binding, grant_document_read_unscanned and grant_settings_save
  "grant_document.link": "Linked a document to a grant workspace",
  "grant_document.upload": "Uploaded a document to a grant customer's company",
  "grant_document.read_unscanned": "Chose to read a file not scanned for malware",
  "grant_settings.save": "Changed the rule for files not scanned for malware",
  // grants Task 11: grant_document_retry, Try again on a document that could not be read
  "grant_document.retry": "Asked to read a grant document again",
  // grants Task 11 fix round 1: private.grant_document_removed, a link that went with its document (an abandoned upload) or its workspace
  "grant_document.remove": "Removed a document from a grant workspace",
  // grants Task 13: grant_opportunity_add_staff and _review, grant_requirement_add and _decide (one rule approved or rejected, with its
  // note), grant_requirement_review_save and _approve
  "grant_opportunity.add": "Added a grant by hand",
  "grant_opportunity.review": "Reviewed a grant added by hand",
  "grant_requirement.add": "Added a grant eligibility rule",
  "grant_requirement.decide": "Approved or rejected a grant eligibility rule",
  "grant_requirement_review.save": "Prepared a grant requirement review",
  "grant_requirement_review.approve": "Approved a grant requirement review",
  // grants Task 22 fix round 1 (C-1): a rejected staff rule reopens its grant's review
  "grant_requirement_review.reopen": "Reopened a grant requirement review after a rule was rejected",
  // grants Task 7: grant_extraction_status, the extraction job's scan result and reading status for a linked document (codes only)
  "grant_document.extract": "Read a grant document for facts",
  // grant facts (grants Task 3): grant_fact_add, _confirm, _reject, _edit (a new row supersedes the old), the extraction's save and the
  // daily expiry (both per workspace, with the fact ids)
  "grant_fact.add": "Added a grant fact",
  "grant_fact.confirm": "Confirmed a grant fact",
  "grant_fact.reject": "Rejected a grant fact",
  "grant_fact.edit": "Corrected a grant fact",
  "grant_fact.extract": "Read facts from a grant document",
  "grant_fact.expire": "Marked grant facts expired",
  // grants Task 23b (ruling T23-e): grant_judgement_add, a staff judgement of an `other` rule from its application (confirmed and rejected
  // as a fact, by owners and admins only)
  "grant_fact.judge": "Recorded a staff judgement of a grant rule",
  // grant retention (grants Task 4): grant_retention_policy_save (and the example the first workspace seeds), grant_retention_assign and
  // grant_dispose_confirm (with the date, the policies that gave it and the ids of the facts whose quote went)
  "grant_retention.policy_save": "Saved a grant retention policy",
  "grant_retention.assign": "Changed which retention policies apply to a grant workspace",
  "grant_document.dispose": "Disposed of a grant document after its retention date",
  // grants Task 20: grant_application_start and grant_application_withdraw (with the reason)
  "grant_application.start": "Started a grant application",
  "grant_application.withdraw": "Withdrew a grant application",
  // Phase 5 (agency operations, spec §8): every Phase 5 writer's action, so later tasks only use them
  "grant_application.lead_set": "Chose the lead of a grant application",
  "grant_application.outside_move": "Moved a grant application prepared outside the platform",
  "grant_milestone.add": "Added a grant milestone",
  "grant_milestone.plan": "Planned the dates of a grant application",
  "grant_package_item.add": "Added a grant checklist item",
  "grant_package_item.set": "Changed a grant checklist item",
  "grant_package_item.accept": "Accepted a document for a grant checklist item",
  "grant_package_item.waive": "Waived a grant checklist item",
  "grant_package_item.request": "Asked the client for grant documents",
  "grant_package_item.import": "Added grant checklist items from the funder's research",
  "grant_version.begin": "Registered a version of a grant application",
  "grant_version.fingerprint": "Recorded the fingerprint of a grant application version",
  "grant_version.internal_approve": "Approved a grant application version inside the agency",
  "grant_version.withdraw": "Withdrew a version of a grant application",
  "grant_client_approval.record": "Recorded the client's decision on a grant application",
  "grant_client_approval.revoke": "Revoked a client approval of a grant application",
  "grant_client_approval.send": "Sent a grant application version for the client's e-signature", // Task 8 fix round 1
  "grant_submission.record": "Recorded a grant application submission",
  "grant_funder_event.record": "Recorded word from a grant funder",
  "grant_outcome.record": "Recorded a grant decision",
  "grant_outcome.correct": "Corrected a grant decision",
  "grant_closeout.record": "Recorded a grant closeout",
  // grants Phase 3 Task 3: grant_source_register and grant_source_approve, the platform owner's (on the platform's own agency)
  "grant_source.register": "Added a grant source",
  "grant_source.approve": "Recorded that a grant source's terms allow its use",
  // grants Phase 3 Task 5: the grant_knowledge_* writers (a shared item's on the platform's own agency)
  "grant_knowledge.add": "Added a grant knowledge item",
  "grant_knowledge.review": "Recorded the license check of a knowledge item",
  "grant_knowledge.exclude": "Excluded a knowledge item from use",
  "grant_knowledge.revoke": "Revoked the license of a knowledge item",
  "grant_knowledge.unexclude": "Took a knowledge item off the excluded list", // Task 5 fix round 1 (M4)
  "grant_knowledge.playbook_save": "Saved a grant playbook",
  // grants Phase 3 Task 15: the grant_ai_rule_* writers (a funder-level rule's on the platform's own agency)
  "grant_ai_rule.record": "Recorded a funder's AI-use rule",
  "grant_ai_rule.approve": "Approved a funder's AI-use rule",
  "grant_ai_rule.supersede": "Replaced a funder's AI-use rule",
  // grants Phase 3 Task 22: the funder research review writers (grant_profile_review_* and grant_profile_item_*)
  "grant_profile_review.save": "Saved a review of funder research",
  "grant_profile_review.approve": "Approved funder research",
  "grant_profile_item.add": "Added a statement to funder research",
  "grant_profile_item.remove": "Removed a statement from funder research",
  // grants Phase 3 Task 29: grant_brief_request and the staff edits of a brief (grant_brief_claim_add, grant_brief_claim_remove)
  "grant_brief.request": "Asked for a strategy brief",
  "grant_brief_claim.add": "Added a statement to a strategy brief",
  "grant_brief_claim.remove": "Removed a statement from a strategy brief",
  // grants Phase 3 Task 33: grant_application_stage_move, grant_brief_submit, grant_brief_approve and grant_signoff_add
  "grant_application.stage_move": "Moved a grant application to another stage",
  "grant_brief.submit": "Submitted a strategy brief for approval",
  "grant_brief.approve": "Approved a strategy brief",
  "grant_signoff.add": "Recorded a sign-off on a strategy brief",
  // grants Phase 3 Task 39: grant_consent_record and grant_consent_revoke
  "grant_consent.record": "Recorded a client's permission to use a document",
  "grant_consent.revoke": "Revoked a client's permission to use a document",
  // Phase 4 Task 3: grant_writer_input_take (written from Task 26, when the take is switched on)
  "grant_writing.input_take": "Took the research for grant writing",
  // Phase 4 Task 4: grant_writing_start, grant_writing_stage_move (Task 23: to internal review, or back to drafting)
  "grant_writing.start": "Started writing a grant application",
  "grant_writing.stage_move": "Moved a grant application's writing to another stage",
  // Phase 4 Task 6: grant_plan_build, grant_plan_save, grant_plan_confirm, grant_plan_notes_request
  "grant_plan.build": "Built a grant application plan",
  "grant_plan.save": "Edited a grant application plan",
  "grant_plan.confirm": "Confirmed a grant application plan",
  "grant_plan.notes_request": "Asked for grant plan notes",
  // Phase 4 Task 9: grant_section_version_save, grant_writer_request_add, grant_writer_request_set
  "grant_section.save": "Saved a grant application section",
  "grant_section.revert": "Restored an earlier version of a grant section",
  "grant_writer_request.add": "Asked for missing grant information",
  "grant_writer_request.set": "Updated a request for missing grant information",
  // Phase 4 Task 10: grant_section_write_request
  "grant_section.write_request": "Asked for a draft of a grant section",
  // Phase 4 Task 12: grant_writing_input_move, grant_section_rebase
  "grant_writing.input_move": "Moved grant writing onto new research",
  "grant_section.rebase": "Moved a grant section onto new research",
  // Phase 4 Task 14: grant_budget_new, grant_budget_line_save, grant_budget_line_remove, grant_budget_link_set, grant_budget_confirm
  "grant_budget.new": "Started a grant budget",
  "grant_budget.line_save": "Saved a grant budget line",
  "grant_budget.line_remove": "Removed a grant budget line",
  "grant_budget.link_set": "Linked a grant budget line to the narrative",
  "grant_budget.confirm": "Confirmed a grant budget",
  // Phase 4 Task 15: grant_budget_proposal_request
  "grant_budget.proposal_request": "Asked for a proposed grant budget structure",
  // Phase 4 Task 17: grant_review_request, grant_finding_set, grant_finding_apply
  "grant_review.request": "Asked for a grant application review",
  "grant_finding.set": "Resolved a grant review finding",
  "grant_finding.apply": "Used a grant reviewer's suggested wording",
  // Phase 4 Task 22: grant_export_create, grant_export_downloaded; fix round 1 (M2): grant_export_tamper_detected
  "grant_export.create": "Made a grant application file",
  "grant_export.download": "Downloaded a grant application file",
  "grant_export.tamper_detected": "Stored client package failed its check",
  // Phase 4 Task 23: grant_writer_signoff_add, grant_writing_stage_move (the release to the client)
  "grant_writer_signoff.add": "Recorded a grant application sign-off",
  "grant_writing.release": "Released a grant application to the client",
  // Phase 4 fix wave FW-d2: private.grant_section_version_write (a save that renumbers a section's sentences clears its budget links)
  "grant_budget.links_clear": "Cleared grant budget links to a rewritten section",
  // grants Phase 3 Task 43a: grant_settings_services_save and the program writers (grant_program_candidate_add, _set, _verify, _retire)
  "grant_settings.services_save": "Changed the services we sell and the states we cover",
  "grant_program.candidate_add": "Added a program lead",
  "grant_program.candidate_set": "Changed a program lead",
  "grant_program.verify": "Checked a program against its official page",
  "grant_program.retire": "Retired a program",
  // grants Phase 3 Task 47: grant_disclosure_record and grant_disclosure_review
  "grant_disclosure.record": "Recorded that the client was told a grant may pay for our services",
  "grant_disclosure.review": "Reviewed a disclosure to the client",
  // grants Phase 3 Task 49: grant_watched_page_add (the platform owner)
  "grant_watched_page.add": "Started checking an official page automatically",
  // grants Phase 3 Task 48a: grant_watched_page_set (the platform owner's Stop watching and Watch again)
  "grant_watched_page.set": "Changed the automatic checks of an official page",
  ...Object.fromEntries(
    Object.entries(SETTINGS).flatMap(([table, noun]) => Object.entries(VERBS).map(([op, verb]) => [`settings.${table}.${op}`, `${verb} ${noun}`])),
  ),
};

// Task 98-4c: no dotted code on screen. A code with no label yet (a later feature's) reads as this; the page keeps the code in data-code.
export const auditLabel = (action: string): string => AUDIT_LABELS[action] ?? "Another change";

// What a row is about, in words (Task 98-4c), by the row's object_type; any other type reads as its words ("some_table" → "Some table").
// `page`: where it lives on the client's pages (or the agency's), so About can link there. A record with a page of its own (a workflow, a
// lender, a partner, a contact, a client) is linked by the Audit log page itself, once it has read that the record still exists.
// `name`: the field of the row's before or after that names the record, for About (Task R5a-2: the calendar records).
const OBJECTS: Record<string, { words: string; page?: string; name?: string }> = {
  agency_offer: { words: "Plans and prices" }, // broker P0 Task 3: its page is gone; older rows keep their words
  // a client row: "client" from the delete and restore functions, "clients" (the table's name) from the settings trigger (fix round 1, M2)
  client: { words: "Client" },
  clients: { words: "Client" },
  pipelines: { words: "Pipeline", page: "settings/pipelines" },
  pipeline_stages: { words: "Stage", page: "settings/pipelines" },
  field_definitions: { words: "Custom field", page: "settings/fields" },
  locations: { words: "Location", page: "settings/locations" },
  client_billing: { words: "Billing", page: "settings/billing" },
  client_plans: { words: "Plan", page: "settings/plan" },
  client_closed_days: { words: "Closed day", page: "settings/closed-days" },
  messaging_settings: { words: "Sending rules", page: "settings/connections" },
  connection: { words: "Connection", page: "settings/connections" },
  webhook_endpoint: { words: "Webhook", page: "settings/connections" },
  phone_number: { words: "Phone number", page: "settings/connections" },
  calls_abroad: { words: "Calls to other countries", page: "settings/phone-numbers" }, // Task C174 (C169)
  scoring_rules: { words: "Scoring rule", page: "settings/scoring" },
  authorization_text: { words: "Authorization text", page: "settings/authorizations" },
  signing_templates: { words: "Signing template", page: "documents" },
  signing_template: { words: "Signing template", page: "documents" },
  signing_fields: { words: "Field of a signing template", page: "documents" },
  signing_request: { words: "Signing request", page: "documents" },
  deal_fees: { words: "Fee line" },
  lender_commission_rules: { words: "Commission rule" },
  client_fee_defaults: { words: "Default client fee" },
  state_deadline: { words: "State deadline" },
  workflow: { words: "Workflow" },
  agency_members: { words: "Member" },
  client_grant: { words: "Access" },
  calendars: { words: "Calendar", page: "settings/calendars", name: "name" },
  services: { words: "Service", page: "settings/calendars?tab=services", name: "name" },
  availability_schedules: { words: "Schedule", page: "settings/calendars?tab=availability", name: "name" },
  availability_overrides: { words: "Special date", page: "settings/calendars?tab=availability", name: "label" },
  calendar_groups: { words: "Calendar group", page: "settings/calendars?tab=groups", name: "name" }, // Task R5c-1
  appointments: { words: "Appointment", page: "calendar?view=list", name: "title" },
};
export const objectWords = (type: string | null): string => (type ? (OBJECTS[type]?.words ?? humanize(type)) : "");
// What a row is about, with the record's own name when the row carries it ("Calendar: Diagnostic visit"; Task R5a-2). `sides`: the row's
// after and before.
export function aboutWords(type: string | null, sides: Record<string, unknown>[]): string {
  const field = type ? OBJECTS[type]?.name : undefined;
  const name = field && sides.map((side) => side[field]).find((value): value is string => typeof value === "string" && value !== "");
  return name ? `${objectWords(type)}: ${name}` : objectWords(type);
}
// A row about a client itself, whichever writer named its type.
export const isClientRow = (type: string | null): boolean => type === "client" || type === "clients";
// The page a row's object lives on: a client's page ("/clients/7/settings/pipelines") while the row names a client, or the agency's own.
export function auditPlace(type: string | null, clientId: number | null): string | null {
  const page = type ? OBJECTS[type]?.page : undefined;
  if (!page) return null;
  if (page.startsWith("/")) return page;
  return clientId === null ? null : `/clients/${clientId}/${page}`;
}

// The UTC day a row's group is headed with ("Today, Oct 17, 2026"), and its time on the row ("8:17 PM"). The page says times are in UTC.
const UTC_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const UTC_WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" });
const UTC_TIME = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
export function auditDay(iso: string, now: Date): string {
  const at = new Date(iso);
  const day = (d: Date) => Date.parse(d.toISOString().slice(0, 10)); // midnight UTC of that day
  const days = Math.round((day(at) - day(now)) / 86_400_000);
  const name = days === 0 ? "Today" : days === -1 ? "Yesterday" : UTC_WEEKDAY.format(at);
  return `${name}, ${UTC_DAY.format(at)}`;
}
export const auditTime = (iso: string): string => UTC_TIME.format(new Date(iso));

// The actions of the Settings area (A27), and the ones whose changes the page can list field by field.
export const SETTINGS_ACTION = /^(settings|client|ghl|connection)\./;
// The actions of the Team area: membership changes and money or vault grants.
export const TEAM_ACTION = /^(member|grant)\./;
