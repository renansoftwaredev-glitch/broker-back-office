// Every action the database writes to audit_log today, in plain words for the Audit log page: the team functions (member.*), the settings
// trigger (settings.<table>.<insert|update|delete> and client.*), the agency_offer trigger (settings.agency_offer.<insert|update>),
// ghl_connection_save (ghl.*), the client_grants trigger (grant.*), vault_legal_hold_set (vault.*), the authorization triggers
// (authorization_text.*, authorization.*), the tradeline removal trigger (tradeline.*, tradeline_report.*), the incident register's trigger
// (security_incident.*, read by owners only), lender_set_status (lender.*), the state deadline functions (deadline.*) and the money audit
// trigger on fees, commissions, commission events, commission rules and the default client fee (money.*), client_plan_set, client_internal_set and the launch backfill (plan.*), the
// engine's workflow and run functions (workflow.*, runs.*), its webhook endpoints (webhook.*), its connections (connection.*), its
// settings tables (closed days, sending rules) and Documents & Contracts (signing.*). A code without a label (a later feature's) shows as the code itself.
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
  // a contact's Do not disturb switch, by a member or a workflow (Task 28b: ids, the channel and the source only)
  "contact.dnd_on": "Turned Do not disturb on",
  "contact.dnd_off": "Turned Do not disturb off",
  "plan.assigned": "Changed the plan",
  "plan.addon_added": "Added an add-on",
  "plan.addon_removed": "Removed an add-on",
  "plan.ai_tier_set": "Changed the AI add-on",
  "plan.internal_set": "Changed the own-account setting",
  ...Object.fromEntries(
    Object.entries(SETTINGS).flatMap(([table, noun]) => Object.entries(VERBS).map(([op, verb]) => [`settings.${table}.${op}`, `${verb} ${noun}`])),
  ),
};

export const auditLabel = (action: string): string => AUDIT_LABELS[action] ?? action;

// The actions of the Settings area (A27), and the ones whose changes the page can list field by field.
export const SETTINGS_ACTION = /^(settings|client|ghl|connection)\./;
// The actions of the Team area: membership changes and money or vault grants.
export const TEAM_ACTION = /^(member|grant)\./;
