// Task R6a-1: the lead engine's shared names, as the outbound_core migration checks them (src/lib/actions/outreach.ts is a "use server"
// file, so it exports its functions only).
export const RUN_KINDS = ["prospecting", "winback"] as const;
export type RunKind = (typeof RUN_KINDS)[number];

export const RUN_STATUSES = ["draft", "review", "running", "paused", "done"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

// check: "Check these"; kept: a person kept a flagged site; finding: its light audit runs (R6a-5); ready: "Ready to approve"; ended: released,
// and its run ended before its email went, with the run's reason (R6c-3 fix round 2, EN460 I3)
export const LEAD_STATES = ["check", "kept", "finding", "ready", "approved", "skipped", "contacted", "done", "ended"] as const;
export type LeadState = (typeof LEAD_STATES)[number];

// Screen decision 13
export const SKIP_REASONS = ["not_our_kind", "wrong_or_leadgen_site", "address_looks_wrong", "weak_finding", "already_talking", "other"] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

export const RUN_SOURCES = ["crm", "upload", "overture", "state_record", "osm"] as const;
export const EMAIL_MODES = ["by_hand", "automatic", "off"] as const;
export const BLOCK_KINDS = ["email", "domain", "phone"] as const;
export const STATE_SETTINGS = ["texas_prospecting", "florida_sales_calls"] as const;
export type StateSetting = (typeof STATE_SETTINGS)[number];
