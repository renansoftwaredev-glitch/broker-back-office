import { existsSync, globSync, readFileSync } from "node:fs";
import { matchesGlob } from "node:path";
import ts from "typescript";
import { expect, test } from "vitest";

// Ruling 54 (docs/superpowers/rulings/2026-10-07-core-crm-rulings.md): service-role code lives only in these files. The files from before
// the funding pack keep their calls; the vault needs Storage signed URLs, and the document link has no user. A new file here needs its own
// reviewed line. The engine plan's ruling 53 list (EP Task 10) extends ALLOWED in this file.
const ALLOWED = [
  "src/app/api/worker/route.ts",
  "src/lib/actions/ghl.ts",
  "src/lib/actions/team.ts",
  "src/lib/data/team.ts",
  "src/lib/vault/server.ts", // ruling 54 allows src/lib/vault/**; only this file of it needs the service role
  "src/app/(public)/d/**",
  // Task 92-11 (C72, C115): the daily vault run (api/vault/dispose, src/lib/vault/dispose.ts removeListed) also removes the files the database
  // listed for removal: vault_removals_due is its one other unscoped listing (paths no vault document has); each client's paths are
  // checked against it, removed through Storage, then dropped through scopedDb (vault_removals_done)
  "src/app/api/vault/**",
  // ruling 53 (engine plan Task 10): the engine route and its kick, webhooks in, OAuth callbacks, the public unsubscribe and review
  // links. The action files ruling 53 names (connections.ts, payments.ts, reviews.ts) are added by the task that first imports the
  // admin client in each. Inside them the client goes through scopedDb, except ruling 53's cross-client calls, pinned in
  // ENGINE_DIRECT_CALLS below: the claim functions engine_match_round, engine_fire_schedules, engine_claim_polls and engine_claim, the
  // engine's read of a run's client row by its id, and webhook_endpoint_resolve.
  "src/app/api/engine/route.ts",
  "src/lib/automation/kick.ts",
  "src/app/api/hooks/**",
  "src/app/api/oauth/**",
  "src/app/(public)/u/**",
  "src/app/(public)/r/**",
  // Task 27 (EF13): the Twilio actions write the client's connection, its Auth Token in Vault and the account columns no member may
  // write, through scopedDb after requireClientAdmin
  "src/lib/actions/connections.ts",
  // Task R5b-1: Book and Move read the person's Google busy times again first. The calendar is read with the member's own session (row-level
  // security, aal2); only then is that calendar's client reached through scopedDb (its Google connection, Vault's token, engine_busy_people
  // and engine_busy_save). Task R5d-2: a change to a repeating booking (changeSeries) tells the contact once through the one-off path, after
  // appointment_series_change made it with the member's own session and the contact was read with it (recipientOf): scopedDb for that
  // client only, as sendOnceLink and sendDepositLink
  "src/lib/actions/calendars.ts",
  // Task 83: a voicemail's audio. The call row is read with the member's own session (row-level security, aal2) first; only then is the
  // client's Auth Token read, through scopedDb, to fetch the recording from the client's own Twilio account
  "src/app/(app)/clients/*/calls/*/voicemail/route.ts", // [clientId] and [callId] read as glob classes, so *
  // Task R4b-1: the Call button. call_start runs with the member's own session (reach, the contact, their cell, the number, the voice gate)
  // first; only then is the client's Auth Token read, through scopedDb, to ring the person's cell from the client's own Twilio account.
  // Task R4b-2: voiceToken reads the client and the person's mode with their own session first (membership, aal2), then the client's
  // calling key and app through scopedDb (call_voice_claim, call_voice_store, Vault); browserCallFailed reads the call with their own
  // session first, then closes only their own browser call that still rings, through scopedDb
  "src/lib/actions/calls.ts",
  // Task 84a (ruling 53): the signer link has no user, like /d/; its helpers read the sealed contract and store the signed copy, and the
  // send action reads the member's own upload (signing_document_key checks the member uploaded it) and calls the service-role steps
  "src/app/(public)/s/**",
  // Task ES-2a: the Verify page's lookup by a file's SHA-256 (signing_verify, the service role's only): no user, like /s/
  "src/app/(public)/verify/**",
  "src/lib/signing/**",
  "src/lib/actions/signing.ts",
  // Task 84b (Ruling EN149): the staff download of a signed copy. vault_open, with the member's own session, checks the vault power, a
  // fresh MFA and the reason and logs the open first; only then is the sealed file fetched from Storage with the service role
  "src/app/(app)/clients/*/documents/*/signed/route.ts", // [clientId] and [requestId] read as glob classes, so *
  // Task 84c (Ruling EN153): a document, offer or stip link is made with the member's own session (row-level security, every check);
  // only then is its token issued, through scopedDb, with document_link_issue_token (issueDocumentLink)
  "src/lib/actions/links.ts",
  "src/lib/actions/offers.ts",
  // Task 84c fix round 1 (Ruling EN154): the same for a proposal link, after the owner's send or "New link" (proposal_issue_token)
  "src/lib/actions/proposals.ts",
  // Task 85b (I25): a template's PDF for the field editor. The member's own session checks the owner or admin role and vault_open the
  // fresh MFA and the reason, and logs the open; only then is the sealed file fetched from Storage with the service role
  "src/app/(app)/clients/*/documents/templates/*/pdf/route.ts", // [clientId] and [templateId] read as glob classes, so *
  // Task 24 (EF13): an invoice is written with the service role, through scopedDb, only after the member's own session read the client
  // (row-level security, aal2) and, for a funding client, the money power; payments go through the database's functions in the member's name
  "src/lib/actions/payments.ts",
  // Task 31 (EF13): a review reply is posted with the client's Google token and saved with review_replied, through scopedDb, only after the
  // member's own session read the review (row-level security) and requireClientAdmin passed
  "src/lib/actions/reviews.ts",
  // Task 38 (EF13): "Send a message" on the contact page. The member's own session reads the contact and its client (row-level security,
  // aal2) first; only then do message_begin, the send and message_finish run with the service role, through scopedDb
  "src/lib/actions/messages.ts",
  // Task R4c-1: Suggest reply. suggestReply reads the conversation, the client and the inputs with the member's own session (row-level
  // security, aal2) and takes the member's count (reply_suggest_take) first; only then are ai_step_facts, usage_take and ai_usage_add (service
  // role only, as R4b-3's summary uses them) called through scopedDb for that client. The inbox page reads ai_step_facts the same way, for
  // the client its own getClient already reached, to show the button
  "src/lib/actions/conversations.ts",
  "src/app/(app)/clients/*/conversations/page.tsx", // [clientId] reads as a glob class, so *
  // AIO-1 fix round 2 (correctness F3): Settings, AI. The member's own session reads the client and the page refuses anyone but owners and
  // admins first; only then does the service role say, read only and through scopedDb, whether the client has a demo line (demo_prospects is
  // the owners' to read), so admins see the Demo line job too
  "src/app/(app)/clients/*/settings/ai/page.tsx",
  // Task 34a: the customer's invoice link has no user, like /s/; its page and view action call invoice_view (service role) with the token,
  // which decides everything (never a draft, never a client in Deleted)
  "src/app/(public)/i/**",
  // Task 36: the customer's estimate link has no user, like /i/; its page reads estimate_view and its answer route estimate_decide (service
  // role), which decide everything from the token's hash; the invoice an acceptance makes is finished through scopedDb for that client
  "src/app/(public)/e/**",
  // Task 41: the customer's pay page has no user, like /i/; its signed token names the client, so every read goes through scopedDb for that
  // client (and the client's own row for its name), and the hosted payment page is asked for with that client's own keys
  "src/app/(public)/pay/**",
  // Task 89 (EN178): the error capture and the webhook outcomes, only through app_error_record and webhook_outcome (service role only,
  // each takes a scrubbed report or a provider and a status, nothing of any client)
  "src/lib/monitoring/record.ts",
  // Task 94a: the partner portal has no CRM user (partners never get an auth row), like /s/; its pages and routes call the partner_* definers
  // (service role only), which take the program code and a hash and filter by the signed-in partner inside SQL. The staff side reads and
  // writes as the member; only "Send a sign-in link" (partner_link_issue, after requireClientAdmin; EN153) and the client's email sender
  // (businessEmail, through scopedDb) use the service role
  "src/app/(public)/partners/**",
  "src/lib/partners/**",
  "src/lib/actions/partners.ts",
  "src/app/(app)/clients/*/funding/partners/(list)/page.tsx", // [clientId] reads as a glob class, so *: whether an email sender is connected
  // Task 69: the connect invite link has no user, like /s/; its page, start and callback call the connect_invite_* steps (service role
  // only), which take a token's hash or an invite's state and decide everything; the connection is then written for that client only,
  // through scopedDb, by the same code as the owner's own connect
  "src/app/(public)/c/**",
  // Audit Task 7 (Ruling EN367: the refresh lists the service-role files, §T7): the audit worker runs without a user. Its route and its
  // kick after a start reach the database through scopedDb for each check's own client, except the cross-client claim (business_audit_claim,
  // as engine_claim) and the evidence bucket's upload of the speed test's screenshot into the check's own client and audit folder; pinned in
  // AUDIT_WORKER_DIRECT_CALLS
  "src/app/api/audit-worker/route.ts",
  "src/lib/business-audit/server.ts",
  // Audit Task 10 (Ruling EN367, refresh §T10; carry C186): the audit's actions sign a screenshot's upload or download in the private
  // audit-evidence bucket (no storage policy, the vault's pattern) and write the person checks' findings through scopedDb, each only after
  // the member's own session read the audit or its evidence through row-level security; pinned in AUDIT_ACTION_DIRECT_CALLS
  "src/lib/actions/business-audits.ts",
  // Task R5b-2: the public booking page has no user, like /c/; one file reaches the service role (the pages and the actions call it), and
  // only through the booking definers, which take the link's parts or the calendar the page resolved and decide everything; pinned in
  // BOOKING_DIRECT_CALLS, with the order of a booking
  "src/lib/booking/server.ts",
  // Task R5d-1: the pay page (no user, as the booking page) and the engine's paid-booking jobs: the pay definers, which take the signed
  // link's ids and decide everything, the cross-client claims (holds that ran out, refunds due), and each booking's own client through
  // scopedDb; pinned in BOOKING_PAY_DIRECT_CALLS
  "src/lib/booking/pay.ts",
  // Task RXb-2: the receptionist's public texting page (/b/<booking slug>/texts, no user, as the booking page): one definer,
  // receptionist_texts_page, which takes the slug and answers the business's name or nothing; pinned with the text tool's test below
  "src/lib/booking/texts-page.ts",
  // Task F1-2a (funding spec §11, §19): the online application has no user, like the booking page; its server file reaches the service role
  // only through the intake definers (funding_intake_view, funding_intake_take, funding_intake_submit, which take the page's slug and decide
  // everything) and the page's footer through scopedDb; the send route calls that file. The portal's new routes are under /d/** above.
  "src/lib/funding/intake-server.ts",
  // Task F1-2d (funding spec §12): the staff send of the application and the deal page's read of it. The deal is read with the member's own
  // session (row-level security) and funding_application_send checks signing_create's rules; only then does scopedDb read the answers,
  // issue the signer's link and send signing's own email, for that client only. The portal's sign route is under /d/** above.
  "src/lib/actions/applications.ts",
  // Task R6a-2: the outreach worker runs without a user (pg_cron, the worker secret). Its route hands the service role to the job registry;
  // the import job reaches the database only through the import's own definers, on the platform tables (no client's rows, so no
  // scopedDb); pinned in OUTREACH_WORKER_DIRECT_CALLS
  "src/app/api/outreach-worker/route.ts",
  // Task F1-3b (funding spec §16.1, §19): the statement worker runs without a user (pg_cron, the worker secret). Its route hands the service
  // role to statement-server.ts, which claims across clients (statement_read_claim, as business_audit_claim) and reaches the read it holds only
  // through that read's own definers (statement_read_key, statement_read_save, statement_read_fail: each refuses a read not held) and the vault
  // bucket's download of its file (after checkPath); the cost and the same-file check go through scopedDb; pinned in
  // STATEMENT_WORKER_DIRECT_CALLS. The actions (src/lib/actions/statements.ts) act as the member and never hold it.
  "src/app/api/statement-worker/route.ts",
  "src/lib/funding/statement-server.ts",
  // Grants Task 5 (spec §11): the grant job worker runs without a user (pg_cron, the worker secret). Its route makes the service role and
  // hands it to runGrantWorker, which claims and ends jobs across clients (grant_jobs_claim, grant_job_finish: service role only) and hands
  // it to each kind's handler; pinned in GRANT_WORKER_DIRECT_CALLS
  "src/app/api/grants/worker/route.ts",
  // Grants Task 20 (spec §9.4, ruling P7): Start a grant application. The member's own session reads the workspace (row-level security, aal2)
  // and starts it (grant_application_start checks the reach again, and that the grant is not closed); only then does the check run with the
  // service role for that one application (runCheck: its reads, and grant_check_save, service role only). Phase 3 Task 31 (ruling T31-a):
  // then that application's assessment (runAssessment: its reads, and grant_assessment_save, service role only), or its re-check job queued
  // when the assessment fails
  "src/lib/actions/grant-applications.ts",
  // Phase 3 Task 8 (spec §15.6): a recorded licence check and "Check again" queue the document's fetch. The member's own session writes the
  // licence check (grant_knowledge_item_review checks the role and the reach) or checks the role and reads the item (row-level security)
  // first; only then is enqueueGrantJob handed the service role, for that one item's fetch_official_document job
  "src/lib/actions/grant-knowledge.ts",
  // Phase 3 Task 16 (spec §15.1, §6.7): Research this funder. The member's own session reads the client and the grant (row-level security)
  // first; only then is the service role used, for that grant's sources' approval (grant_source_usable), the award syncs already going
  // (grant_jobs), its fetch_official_document and sync_awards jobs for the asking client, and that client's AI limit (ai_step_facts)
  "src/lib/actions/grant-research.ts",
  // Grants Task 21 (spec §9.4, ruling T21-d): a grant's page reads its record with the member's own session (row-level security) and, after the
  // page is sent, asks for that one public record's detail again: grant_jobs (service role only) for a fetch_detail job of its key in the last
  // DETAIL_MAX_AGE_HOURS, then enqueueGrantJob; pinned in GRANT_WORKER_DIRECT_CALLS
  "src/lib/grants/detail-fetch.ts",
  // Phase 3 Task 26 (spec §6.7, §15.1, §16.2): the Funder research page reads the client and the grant with the member's own session first
  // (getClient, loadResearchPage: row-level security); only then does loadResearchProgress use the service role, for that grant's research
  // versions and their sections' stored answers (the research cache, service role only), the extract runs of those sections (any client's),
  // this client's runs on the grant (paused at the limit), and, for owners and admins, the whole run's calls not in the cache; it writes
  // nothing. Each use pinned in GRANT_WORKER_DIRECT_CALLS (fix round 1, I-1)
  "src/lib/grants/progress.ts",
  // Phase 4 Task 22 (spec §15.6, ruling T19-b): a client package's download. The export row is read with the member's own session (row-level
  // security, aal2; not visible: 404, no audit row), then vault_open, also with their session, checks the reach, a fresh MFA and the reason
  // and logs the open first (as the signed copy, EN149); only then is the sealed file fetched from Storage with the service role
  // (openSealed). An internal draft is rebuilt with the member's session alone. storeClientPackage, handed the client by its caller, is
  // pinned in GRANT_WORKER_DIRECT_CALLS
  "src/app/api/grants/exports/*/route.ts", // [exportId] reads as a glob class, so *
  // Phase 4 Task 23 (spec §16.1, contract §12 C-2): Release to the client. The member's own session checks the role first (requireClientAdmin:
  // row-level security, aal2), reads every row the package is made from, runs the checks and records the export (grant_export_create,
  // which checks the role and every release check again); only then is the service role handed to storeClientPackage for that one export
  // (pinned in GRANT_WORKER_DIRECT_CALLS), and the move runs with the member's own session again
  "src/lib/actions/grant-release.ts", // fix round 1 (M5): the release's own file only
  // Phase 4 Task 26c (ruling T26a-c): Start writing and Take the new research. The member's own session reads the application first
  // (reachable or proposalOf: row-level security, aal2, the grant desk) and Phase 3's packet (phase3Source.take); only then is the client
  // reached through scopedDb, for grant_writer_input_take (service role only), which checks the member's reach again and the packet
  "src/lib/actions/grant-writing.ts",
  // Phase 4 final merge fix round 1 (ruling M-g): the AI switches before a request for model work. The member's own session reads the record
  // first (row-level security, aal2, the grant desk); only then is ai_step_facts (service role only) read through scopedDb for that
  // client; pinned below
  "src/lib/actions/grant-ai-on.ts",
  // Task R6b-2 (H17, EN428 C17): Start win-back. The member's own session checks the role first (requireClientAdmin: row-level security,
  // aal2); only then is that client reached through scopedDb (startWinback, which calls winback_start, service role only); pinned below
  "src/lib/actions/winback.ts",
  // Task R6c-2: Settings → Sending. The member's own session checks the role first (requireClientAdmin: row-level security, aal2), and the
  // sender_* functions check it again with Trifecta's own account; only then is the client reached through scopedDb, to save a domain's
  // live record check (sender_domain_checked, service role only); pinned below
  "src/lib/actions/sending.ts",
  // Task R6a-7: the prospecting screens' actions. The member's own session reads the run first (row-level security, aal2); only then is that
  // client reached through scopedDb, for the New run preview (previewRun: outbound_candidates, service role only, which refuses any account
  // but Trifecta's own, OB018) and the kick after Start or Resume (findRun, the find job's own call for that one run)
  "src/lib/actions/prospecting.ts",
  // Task R6c-4: the deliverability actions (a seed test, Google's spam rate, Resume). Each runs its definer with the member's own session
  // first (membership, aal2, Trifecta's own account, the role where it needs one); only then does it ask the health job's check for that
  // account's own mailboxes (checkHealth: outreach_health_read for that client, sender_health_apply through scopedDb); pinned below
  "src/lib/actions/deliverability.ts",
  // Task R6b-4: the structured editor, its Rules check as the person types and its Save, and the LinkedIn note. The member's own session opens
  // the draft first (outreach_draft_revise: membership, aal2, Trifecta's own account) or reads the lead (row-level security) on Trifecta's own
  // account (is_trifecta_account); only then is that client reached through scopedDb, for the lead's fact sheet and the save
  // (outreach_check_save, linkedin_note_save, service role only). src/lib/outreach/review.ts takes the scopedDb from these and never holds it
  "src/lib/actions/review.ts",
  "src/app/(app)/clients/*/prospecting/review/**",
  // Task R6d-2: the answer to a prospect's reply. The member's own session acts first (outreach_reply_relabel or outreach_stop_lift, the
  // reply read through row-level security, outreach_answer_send, outreach_draft_revise: membership, aal2, Trifecta's own account); only then is
  // that client reached through scopedDb, for what the label starts (afterReplyLabel: outreach_yes_start, the full audit, the drafted answer,
  // outreach_reply_wait), the answer's footer and the send (message_begin, the mailbox, message_finish), and the answer's editor (its fact sheet)
  "src/lib/actions/replies.ts",
  "src/app/(app)/clients/*/prospecting/replies/answer/**",
  // Task R5c-4: Settings, My appointment alerts' "Text me a code". The person's own session reads the client and their cell first (my_alerts:
  // membership, aal2); only then is that client reached through scopedDb, to keep the code's hash (staff_cell_code_make, service role only),
  // text it from the client's own number and record the outcome (staff_message_done)
  "src/lib/actions/my-alerts.ts",
  // Task R5c-3: Settings, My calendar's Disconnect. The person's own session reads their own row first (person_google: row-level security
  // keeps each to their own, aal2); only then is that client reached through scopedDb, to read their token for one call and revoke it at
  // Google (person_google_secret_read, service role only); my_google_disconnect then runs with their own session
  "src/lib/actions/my-calendar.ts",
  // Task DS-2 (demo-sprint-spec.md §2 D-c, §9): the demo line. Every action and page loads the prospect with the member's own session first
  // (loadProspect: row-level security, owners of its agency only, aal2); only then is that prospect's client reached through scopedDb, for
  // the typed chat's service-role definers (demo_chat_begin, receptionist_text_save, receptionist_session_end, receptionist_message_take,
  // the live tools, ai_usage_add) and the setup's knowledge pages (DS-3, DS-4)
  "src/lib/demo/**",
  "src/lib/actions/demo-*.ts",
  // Phase 5
  // Grants Phase 5 Task 3 (ruling T3-a, as Task 84c): "Ask the client" makes the link with the member's own session (grant_package_request
  // checks the reach and calls document_link_create); only then is its token issued, through scopedDb, with document_link_issue_token
  // (issueDocumentLink)
  "src/lib/actions/grant-checklist.ts",
  // Grants Phase 5 Task 4 (spec D5-6, contract C-2), bridge B4: registerVersion and the release run grant_version_begin or grant_version_from_release
  // with the member's own session first (reach, role, the workspace's document or its released package); only then is that document's stored path
  // read through scopedDb, checked (checkPath), its object hashed (fingerprintStoredObject) and the hash recorded for that version
  // (grant_version_fingerprint_set, service role only; pinned in GRANT_WORKER_DIRECT_CALLS)
  "src/lib/grants/ops/version-file.ts",
  // Task F2-P (Ruling EN970): the one read of whether a client is our own agency's (public.own_agency_client, the service role's only), for
  // a page or action that has already reached the client with the member's own session, through scopedDb
  "src/lib/clients/own-agency.ts",
];
const ADMIN_MODULE = "src/lib/supabase/admin.ts";

// Service-role code in any form: an import of the admin module (static or dynamic, either quote, by alias, by relative path or as
// "./admin" next to it), its function's name, or the key's variable.
const SERVICE_ROLE = /supabase\/admin["']|["']\.\/admin(\.[cm]?[jt]s)?["']|createAdminSupabase|SUPABASE_SERVICE_ROLE_KEY/;

test("only the ruling 54 files reach the service-role client", () => {
  const files = globSync("src/**/*.{ts,tsx,js,mjs}")
    .map((f) => f.replaceAll("\\", "/"))
    .filter((f) => f !== ADMIN_MODULE && SERVICE_ROLE.test(readFileSync(f, "utf8")));
  expect(files.filter((f) => !ALLOWED.some((g) => matchesGlob(f, g)))).toEqual([]);
}, 30_000); // reads every src file: under 1 s alone, past Vitest's 5 s default at ~100% CPU in a full run (Merge 92-12 gate)

test("the engine's service-role files are on the allow-list", () =>
  expect(ALLOWED).toEqual(expect.arrayContaining(["src/app/api/engine/route.ts", "src/lib/automation/kick.ts"])));

test("the webhooks-in route (Task 11, the first src/app/api/hooks/** file) is on the allow-list", () => {
  const route = "src/app/api/hooks/in/[publicId]/route.ts";
  expect(existsSync(route)).toBe(true);
  expect(ALLOWED.some((g) => matchesGlob(route, g))).toBe(true);
  expect(ALLOWED.some((g) => matchesGlob("src/app/api/hookshot/route.ts", g))).toBe(false);
});

test("the Google OAuth callback (Task 20, the first src/app/api/oauth/** file) is on the allow-list, and the Google code is not", () => {
  const route = "src/app/api/oauth/google/callback/route.ts";
  expect(existsSync(route)).toBe(true);
  expect(ALLOWED.some((g) => matchesGlob(route, g))).toBe(true);
  // startGoogleConnect makes the state with the member's own session; only the callback stores the token with the service role
  expect(SERVICE_ROLE.test(readFileSync("src/lib/connectors/google/oauth.ts", "utf8"))).toBe(false);
});

test("Twilio (Task 27): the status route and the connections actions are on the allow-list, and the connector code is not", () => {
  const route = "src/app/api/hooks/twilio/status/route.ts";
  expect(existsSync(route)).toBe(true);
  expect(ALLOWED.some((g) => matchesGlob(route, g))).toBe(true);
  expect(ALLOWED).toContain("src/lib/actions/connections.ts");
  // the actions reach the service role only after requireClientAdmin, and only through scopedDb
  const actions = readFileSync("src/lib/actions/connections.ts", "utf8");
  expect(actions.match(/createAdminSupabase\(\)/g)).toHaveLength(1);
  expect(actions).toMatch(/scopedDb\(createAdminSupabase\(\), client\)/);
  for (const file of globSync("src/lib/connectors/twilio/*.ts")) expect(SERVICE_ROLE.test(readFileSync(file, "utf8")), file).toBe(false);
});

// Audit Task 14 (refresh §T14): proposals.ts is on the allow-list for the link's token. The send reads the audit a draft uses with the
// member's own session first (loadAuditForProposal, row-level security), never with the service role, and the feed holds no service role.
test("proposals (Audit Task 14): the send reads the draft's audit with the member's session before the service role issues the link", () => {
  const text = readFileSync("src/lib/actions/proposals.ts", "utf8");
  const start = text.indexOf("export async function sendProposal(");
  const send = text.slice(start, start + text.slice(start).search(/\r?\n\}\r?\n/));
  expect(send.indexOf("loadAuditForProposal(supabase,")).toBeGreaterThan(-1);
  expect(send.indexOf("loadAuditForProposal(supabase,")).toBeLessThan(send.indexOf("issueProposalLink("));
  expect(text.match(/createAdminSupabase\(\)/g)).toHaveLength(1); // issueProposalLink's only
  expect(SERVICE_ROLE.test(readFileSync("src/lib/business-audit/for-proposal.ts", "utf8"))).toBe(false);
});

// Task DS-4 (EN812 M7, DS-2 review): the demo line's setup reaches the service role in one place, the website pre-fill (its AI guard and
// count), only through scopedDb; its action checks the owner and reads the prospect with the member's own session first. Save and Make live
// never reach it (tests/unit/demo/prospect-actions.test.ts runs the actions in that order).
// AIO-1 fix round 2 (correctness F3): Settings, AI asks the service role one thing, after the owners-and-admins check: whether the client
// has a demo prospect, a read through scopedDb
test("Settings, AI: after the owners-and-admins check, the service role only reads whether the client has a demo line, through scopedDb", () => {
  const page = readFileSync("src/app/(app)/clients/[clientId]/settings/ai/page.tsx", "utf8");
  expect(page.match(/createAdminSupabase\(\)/g)).toHaveLength(1);
  expect(page).toContain(`scopedDb(createAdminSupabase(), client.id).select("demo_prospects", "id").limit(1)`);
  expect(page.indexOf("if (!canManageBilling(await getMemberRoles(), client.agency_id)) notFound();")).toBeGreaterThan(-1);
  expect(page.indexOf("notFound();")).toBeLessThan(page.indexOf("scopedDb(createAdminSupabase()"));
});

test("demo line (DS-4): Start checks the owner and reads the prospect as the member before the pre-fill, the one service-role reach, through scopedDb", () => {
  const actions = readFileSync("src/lib/actions/demo-prospects.ts", "utf8");
  const prefill = readFileSync("src/lib/demo/prefill.ts", "utf8");
  expect(SERVICE_ROLE.test(actions)).toBe(false);
  expect(prefill.match(/createAdminSupabase\(\)/g)).toHaveLength(1);
  expect(prefill).toMatch(/scopedDb\(createAdminSupabase\(\), p\.clientId\)/);
  const start = actions.slice(actions.indexOf("export async function startProspect("));
  expect(start.indexOf("await ownerSession()")).toBeGreaterThan(-1);
  expect(start.indexOf("await ownerSession()")).toBeLessThan(start.indexOf("await ownProspect(supabase, agencyId, id)"));
  expect(start.indexOf("await ownProspect(supabase, agencyId, id)")).toBeLessThan(start.indexOf("prefillFromSite("));
  expect(actions.match(/prefillFromSite\(/g)).toHaveLength(1); // Start's one call
});

test("calls (Task 83): the voicemail route reads the call as the member before it reaches the service role, only through scopedDb", () => {
  const route = readFileSync("src/app/(app)/clients/[clientId]/calls/[callId]/voicemail/route.ts", "utf8");
  expect(route.match(/createAdminSupabase\(\)/g)).toHaveLength(1);
  expect(route).toMatch(/scopedDb\(createAdminSupabase\(\), clientId\)/);
  expect(route.indexOf('supabase.from("calls")')).toBeGreaterThan(-1);
  expect(route.indexOf('supabase.from("calls")')).toBeLessThan(route.indexOf("createAdminSupabase()"));
});

test("reviews (Task 31): the reply action reads the review and checks the role as the member first, then reaches the service role only through scopedDb; the connector never does", () => {
  const action = readFileSync("src/lib/actions/reviews.ts", "utf8");
  expect(action.match(/createAdminSupabase\(\)/g)).toHaveLength(1);
  expect(action).toMatch(/scopedDb\(createAdminSupabase\(\), review\.client_id\)/);
  expect(action.indexOf('supabase.from("reviews")')).toBeGreaterThan(-1);
  expect(action.indexOf("requireClientAdmin(supabase, userId, review.client_id)")).toBeGreaterThan(action.indexOf('supabase.from("reviews")'));
  expect(action.indexOf("requireClientAdmin(supabase, userId, review.client_id)")).toBeLessThan(action.indexOf("createAdminSupabase()"));
  expect(SERVICE_ROLE.test(readFileSync("src/lib/connectors/google/gbp.ts", "utf8"))).toBe(false);
});

test("Resend (Task 58): the events route is on the allow-list, and the connector code never reaches the service role", () => {
  const route = "src/app/api/hooks/resend/[publicId]/route.ts";
  expect(existsSync(route)).toBe(true);
  expect(ALLOWED.some((g) => matchesGlob(route, g))).toBe(true);
  for (const file of globSync("src/lib/connectors/resend/*.ts")) expect(SERVICE_ROLE.test(readFileSync(file, "utf8")), file).toBe(false);
  expect(SERVICE_ROLE.test(readFileSync("src/lib/connectors/dmarc.ts", "utf8"))).toBe(false);
});

test("GoHighLevel texting (Task 70) has no route of its own and its connector code never reaches the service role", () => {
  expect(existsSync("src/app/api/hooks/ghl")).toBe(false); // EN131: replies and STOP come by the poll
  for (const file of globSync("src/lib/connectors/ghl-sms/*.ts")) expect(SERVICE_ROLE.test(readFileSync(file, "utf8")), file).toBe(false);
});

test("connect invites (Task 69): the /c/ page and routes are on the allow-list, and the invite and connector code never reach the service role", () => {
  for (const route of ["src/app/(public)/c/[token]/page.tsx", "src/app/(public)/c/[token]/start/route.ts", "src/app/(public)/c/callback/[provider]/route.ts"]) {
    expect(existsSync(route), route).toBe(true);
    expect(ALLOWED.some((g) => matchesGlob(route, g)), route).toBe(true);
  }
  expect(ALLOWED.some((g) => matchesGlob("src/app/(public)/cx/page.tsx", g))).toBe(false);
  for (const file of ["src/lib/connectors/invites.ts", "src/lib/connectors/google/oauth.ts", "src/lib/connectors/stripe/connect.ts"]) {
    expect(SERVICE_ROLE.test(readFileSync(file, "utf8")), file).toBe(false);
  }
});

test("the admin module stays server-only", () => {
  expect(readFileSync(ADMIN_MODULE, "utf8")).toMatch(/^import "server-only";$/m);
});

test("the check and the globs catch what they must", () => {
  for (const line of [
    `import { createAdminSupabase } from "@/lib/supabase/admin";`,
    `await import('@/lib/supabase/admin')`,
    `from "../supabase/admin"`,
    `export { x } from "./admin";`,
    `require("./admin.js")`,
    `const key = process.env.SUPABASE_SERVICE_ROLE_KEY;`,
    `const db = createAdminSupabase();`,
  ]) {
    expect(SERVICE_ROLE.test(line), line).toBe(true);
  }
  expect(SERVICE_ROLE.test(`import { AdminPanel } from "./admin-panel";`)).toBe(false);
  expect(matchesGlob("src/app/(public)/d/[token]/page.tsx", "src/app/(public)/d/**")).toBe(true);
  expect(matchesGlob("src/app/public/d/x.ts", "src/app/(public)/d/**")).toBe(false);
  expect(ALLOWED.some((g) => matchesGlob("src/lib/vault/files.ts", g))).toBe(false); // browser code: never the service role
  expect(ALLOWED.some((g) => matchesGlob("src/lib/actions/vault.ts", g))).toBe(false); // the vault's actions reach Storage through server.ts
});

// ---------------------------------------------------------------- ruling 53 inside the engine's files (final review B, EN93)

// The engine's files hold the service-role client in a value named `admin` (run.ts gets it from runEngine's caller, so the import check
// above never sees what run.ts does with it). Read from each file's syntax tree, every use of that value must be a direct call pinned here
// (ruling 53's cross-client calls), or handing it to scopedDb or to run.ts's read of its run's client row; a `createAdminSupabase()` must
// land in such a value or go straight to scopedDb. Anything else (another table or function, a name that is not a literal, passing it to
// a step, an alias) is listed, and fails the test until it gets its own reviewed line.
// Task 25: Trifecta's own Stripe account's webhook code is scanned too (the route hands it the client after the signature check).
// Task R4a-2: Send later's drain, which the engine's tick hands its client.
const ENGINE_FILES = ["src/lib/automation/**", "src/app/api/engine/**", "src/app/api/hooks/**", "src/app/api/oauth/**", "src/lib/connectors/stripe/**", "src/lib/conversations/drain.ts", "src/lib/conversations/autopilot.ts"];
const ENGINE_DIRECT_CALLS = [
  // the owners' and admins' addresses for the daily alert, by user id, through the auth admin API in the engine route only (Task 21)
  "src/app/api/engine/route.ts: auth (not a literal name)",
  "src/app/api/engine/route.ts: getUserById (not a literal name)",
  // Task 41: the client of the Authorize.net connection whose webhook address this is, by the connection's id (then written through
  // scopedDb only, after that connection's own signature check)
  "src/app/api/hooks/authorizenet/[hookKey]/route.ts: from connections",
  // Task 48: the same for the Calendly connection whose webhook address this is, by its random hook key (its own signing key, then
  // scopedDb only)
  "src/app/api/hooks/calendly/[hookKey]/route.ts: from connections",
  "src/app/api/hooks/in/[publicId]/route.ts: rpc webhook_endpoint_resolve", // the endpoint and its client, by public id
  "src/app/api/hooks/resend/[publicId]/route.ts: from webhook_endpoints", // the Resend endpoint and its client, by public id (Task 58)
  // Task 25: Trifecta's own Stripe account, after the signature check. Its event ids are Trifecta's, no client's; the event's object is
  // re-fetched from Stripe, and then a client's billing row is found by its Stripe customer id, or a proposal by the id Trifecta put on its
  // own payment link (whose client is then written through scopedDb only)
  // Task 26: the clients' own Stripe accounts (Connect), after the signature check: the event ids, and the one client whose stripe
  // connection holds the event's account (then written through scopedDb only)
  "src/app/api/hooks/stripe/connect/[hookKey]/route.ts: from connections",
  // Task 34a: a paid event for an account no client holds any more (disconnected): the invoice or link Trifecta made, by its Stripe id,
  // so the payment is recorded on that invoice's client (then through scopedDb only)
  "src/app/api/hooks/stripe/connect/[hookKey]/route.ts: from invoices",
  "src/app/api/hooks/stripe/connect/[hookKey]/route.ts: rpc stripe_event_done",
  "src/app/api/hooks/stripe/connect/[hookKey]/route.ts: rpc stripe_event_seen",
  "src/app/api/hooks/stripe/platform/[hookKey]/route.ts: handed to applyPlatformEvent",
  "src/app/api/hooks/stripe/platform/[hookKey]/route.ts: rpc stripe_event_done",
  "src/app/api/hooks/stripe/platform/[hookKey]/route.ts: rpc stripe_event_seen",
  "src/app/api/hooks/twilio/inbound/route.ts: from messaging_settings", // the client that owns the Messaging Service (Task 28)
  "src/app/api/hooks/twilio/inbound/route.ts: from phone_numbers", // F2-O fix round 1 (m7a): a text naming no service: the client of the one number it was sent to
  "src/app/api/hooks/twilio/status/route.ts: from messages", // the message's client, by our own message id (Task 27)
  "src/app/api/hooks/twilio/transcript/route.ts: from call_transcripts", // the transcript by Twilio's GT id, its call and its client's account (Task R4b-3)
  "src/app/api/hooks/twilio/voice/[step]/route.ts: from calls", // the client of the call a recording or a forward leg is for (Task 83, C1)
  "src/app/api/hooks/twilio/voice/[step]/route.ts: from calls", // a call out's end: the call by our id, holding its key's hash (Task R4b-1)
  "src/app/api/hooks/twilio/voice/[step]/route.ts: from phone_numbers", // the client that owns the called number (Task 83)
  "src/app/api/hooks/twilio/voice/out/route.ts: from calls", // the call out by our id, holding its key's hash, and its client (Task R4b-1)
  // Task R5c-3: the booking page's own booking, written at once: its one job claimed (google_events_claim with p_appointment), checked to be
  // that client's, then written through its scopedDb
  "src/lib/automation/google-writes.ts: rpc google_events_claim",
  "src/lib/automation/run.ts: from clients", // the run's client's own row, by its id
  "src/lib/automation/run.ts: handed to drainAiReplies", // Auto-pilot and auto-suggest (Task R4c-2), whose own uses are listed below
  "src/lib/automation/run.ts: handed to drainScheduled", // Send later's drain (Task R4a-2), whose own uses are the two below
  "src/lib/automation/run.ts: handed to drainStaffAlerts", // appointment alerts to the team (Task R5c-4), whose own use is below
  "src/lib/automation/run.ts: handed to runBookingPayments", // Task R5d-1: paid bookings' holds and refunds (booking/pay.ts, pinned below)
  "src/lib/automation/run.ts: rpc engine_busy_alerts_due", // the daily "Google busy times stopped" email's clients, across clients (Task R5b-1)
  "src/lib/automation/run.ts: rpc engine_claim",
  "src/lib/automation/run.ts: rpc engine_claim_client_messages", // funding and credit-repair client messages due across clients (Task 72)
  "src/lib/automation/run.ts: rpc engine_claim_polls",
  "src/lib/automation/run.ts: rpc engine_due_alerts", // the daily alert's workflows across clients (Task 21)
  "src/lib/automation/run.ts: rpc engine_fire_schedules",
  "src/lib/automation/run.ts: rpc engine_match_round",
  "src/lib/automation/run.ts: rpc engine_person_google_alerts_due", // Task R5c-3: the people to tell their own Google stopped, across clients
  "src/lib/automation/run.ts: rpc engine_person_google_claim", // Task R5c-3: people's own Google due a busy times read, across clients (a lease each)
  "src/lib/automation/run.ts: rpc google_events_claim", // bookings to write to Google Calendar across clients (Task R5b-4; a lease each)
  "src/lib/automation/run.ts: rpc invoice_send_claim", // repeating invoices to send across clients (Task 35; the CTE claim, a lease each)
  "src/lib/automation/run.ts: rpc results_email_claim", // the monthly results emails queued across clients (Task 91; the CTE claim, a lease each)
  "src/lib/automation/run.ts: rpc signing_bulk_claim", // the bulk sends' items due across clients (Task 87; the CTE claim, a lease each)
  "src/lib/automation/run.ts: rpc signing_due_reminders", // the signing reminders due across clients (Task 84b; claimed once each)
  "src/lib/automation/run.ts: rpc signing_held_due", // the held signed-copy and cancelled emails across clients (Task 92 C118; claimed once a slot)
  // Task R5c-4: the staff alerts due across clients (a lease each, after the staff gate); everything else through each job's client's scopedDb
  "src/lib/automation/staff-alerts.ts: rpc staff_alerts_claim",
  "src/lib/connectors/stripe/platform.ts: from proposals", // the proposal by the id on Trifecta's own payment link (Task 25)
  "src/lib/connectors/stripe/platform.ts: handed to applySubscription", // a subscription event (Task 25)
  "src/lib/connectors/stripe/platform.ts: handed to applySubscription", // an invoice event, by the invoice's subscription (Task 25)
  "src/lib/connectors/stripe/platform.ts: handed to recordProposalPayment", // a Checkout Session event (Task 25)
  "src/lib/connectors/stripe/platform.ts: rpc billing_from_stripe", // a client's billing row, by its Stripe customer id (Task 25)
  "src/lib/connectors/stripe/platform.ts: rpc billing_payment_received", // its payment, into the agency's alert client (Task 101)
  // Task R4c-2: Auto-pilot and auto-suggest's sweep: the conversations due across clients (a lease each); for each, its own client's row by
  // id and its contact (readRecipient, checked against the row's client); everything else through scopedDb
  "src/lib/conversations/autopilot.ts: from clients",
  "src/lib/conversations/autopilot.ts: handed to answer",
  "src/lib/conversations/autopilot.ts: handed to readRecipient",
  "src/lib/conversations/autopilot.ts: rpc ai_reply_claim",
  "src/lib/conversations/drain.ts: handed to readRecipient", // a claimed row's contact and its client by id, checked against the row's client (Task R4a-2)
  "src/lib/conversations/drain.ts: rpc scheduled_messages_claim", // the scheduled messages due across clients (Task R4a-2; claimed once each, a lease each)
];
const HANDED_TO = new Set(["scopedDb", "readClient"]);

// Each use of the service-role client in one file that is not a declaration or an allowed hand-off: "<file>: rpc <name>" for a direct call
// with a literal name, else what the use is.
function serviceRoleUses(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const uses: string[] = [];
  const calleeOf = (call: ts.CallExpression) => (ts.isIdentifier(call.expression) ? call.expression.text : call.expression.getText(source));
  // what is done with the client, `value` (`admin`, or `deps.admin`); `strict`: any other use is listed too (an alias, a step's argument)
  const classify = (value: ts.Expression, strict: boolean) => {
    const parent = value.parent;
    if (ts.isPropertyAccessExpression(parent) && parent.expression === value) {
      const call = parent.parent;
      const [first] = ts.isCallExpression(call) && call.expression === parent ? call.arguments : [];
      uses.push(`${file}: ${parent.name.text} ${first && ts.isStringLiteral(first) ? first.text : "(not a literal name)"}`);
    } else if (ts.isElementAccessExpression(parent) && parent.expression === value) uses.push(`${file}: ElementAccessExpression`);
    else if (ts.isCallExpression(parent) && parent.arguments.includes(value)) {
      if (!HANDED_TO.has(calleeOf(parent))) uses.push(`${file}: handed to ${calleeOf(parent)}`);
    } else if (strict) uses.push(`${file}: ${ts.SyntaxKind[parent.kind]}`);
  };
  const visit = (node: ts.Node) => {
    const parent = node.parent;
    if (ts.isIdentifier(node) && node.text === "admin" && parent) {
      const declaration =
        ((ts.isPropertyAssignment(parent) || ts.isPropertySignature(parent) || ts.isParameter(parent) || ts.isVariableDeclaration(parent) ||
          ts.isPropertyDeclaration(parent)) && parent.name === node) ||
        (ts.isBindingElement(parent) && parent.name === node && !parent.propertyName);
      // `x.admin`: only its use as a client counts (`powers.admin` is a role flag, read as a value)
      if (ts.isPropertyAccessExpression(parent) && parent.name === node) classify(parent, false);
      else if (!declaration) classify(node, true);
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "createAdminSupabase" && parent) {
      const named = (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent)) && parent.initializer === node && parent.name.getText(source) === "admin";
      const scoped = ts.isCallExpression(parent) && calleeOf(parent) === "scopedDb" && parent.arguments[0] === node;
      if (!named && !scoped) uses.push(`${file}: createAdminSupabase() in ${ts.SyntaxKind[parent.kind]}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return uses;
}

test("ruling 53: the engine's files call the service-role client directly only for the cross-client calls", () => {
  const files = globSync("src/**/*.{ts,tsx}")
    .map((f) => f.replaceAll("\\", "/"))
    .filter((f) => ENGINE_FILES.some((g) => matchesGlob(f, g)));
  expect(files).toEqual(expect.arrayContaining(["src/lib/automation/run.ts", "src/lib/automation/kick.ts", "src/app/api/engine/route.ts"]));
  expect(files.flatMap((f) => serviceRoleUses(f, readFileSync(f, "utf8"))).sort()).toEqual(ENGINE_DIRECT_CALLS);
});

// Task 92-11 fix round 1 (N-6): the daily vault run's service-role uses, pinned as ENGINE_DIRECT_CALLS pins the engine's. Its cross-client
// calls are the lease and the two listings (vault_dispose_due, vault_removals_due); each item's or client's write goes through scopedDb.
const VAULT_RUN_DIRECT_CALLS = [
  "src/lib/vault/dispose.ts: handed to disposeOne", // one due item, written through scopedDb for its client (vault_mark_disposed)
  "src/lib/vault/dispose.ts: handed to dropRemoved", // one client's removed paths, dropped through scopedDb (vault_removals_done)
  "src/lib/vault/dispose.ts: rpc vault_dispose_claim",
  "src/lib/vault/dispose.ts: rpc vault_dispose_due",
  "src/lib/vault/dispose.ts: rpc vault_dispose_release",
  "src/lib/vault/dispose.ts: rpc vault_removals_due",
  "src/lib/vault/dispose.ts: storage (not a literal name)", // the vault bucket's remove, after checkPath (disposeOne)
  "src/lib/vault/dispose.ts: storage (not a literal name)", // the same, for a batch of listed paths each checked against its client (removeListed)
];

test("the daily vault run calls the service-role client directly only for the lease, the two listings and Storage", () => {
  const file = "src/lib/vault/dispose.ts";
  expect(serviceRoleUses(file, readFileSync(file, "utf8")).sort()).toEqual(VAULT_RUN_DIRECT_CALLS);
});

// Audit Task 7: the audit worker's service-role uses, pinned as the engine's are. Every check's save goes through scopedDb for its client.
const AUDIT_WORKER_DIRECT_CALLS = [
  "src/lib/business-audit/server.ts: from clients", // the claimed checks' own clients' time zones only (fix round 1, I1: dates in the account's zone)
  "src/lib/business-audit/server.ts: rpc business_audit_claim", // the due checks across clients (a lease each; never a deleted or demo client)
  // Audit Task 15: the daily pass's listing of the evidence files to remove, every client's (never a client in Deleted, never a path an
  // evidence row names); each client's paths are then dropped through scopedDb (business_audit_removals_done)
  "src/lib/business-audit/server.ts: rpc business_audit_removals_due",
  "src/lib/business-audit/server.ts: storage (not a literal name)", // the screenshot, into <client>/<audit>/ of the audit-evidence bucket
  "src/lib/business-audit/server.ts: storage (not a literal name)", // Task 15: the listed files' removal from the audit-evidence bucket
  // Task RXc-1: the receptionist's knowledge pages due a new read, across clients (a lease each; never a client in Deleted, a demo agency's,
  // or one the receptionist is not for); each page's read is then saved through its own client's scopedDb (receptionist_knowledge_refresh_save)
  "src/lib/receptionist/knowledge-refresh.ts: rpc receptionist_knowledge_refresh_claim",
];

test("the audit worker calls the service-role client directly only for the claims, its clients' time zones, the screenshot and the removals", () => {
  const files = ["src/app/api/audit-worker/route.ts", "src/lib/business-audit/server.ts", "src/lib/receptionist/knowledge-refresh.ts"];
  expect(files.flatMap((f) => serviceRoleUses(f, readFileSync(f, "utf8"))).sort()).toEqual(AUDIT_WORKER_DIRECT_CALLS);
  // the rest of the audit's code never holds the service role
  for (const file of globSync("src/lib/business-audit/*.ts").map((f) => f.replaceAll("\\", "/")).filter((f) => !files.includes(f))) {
    expect(SERVICE_ROLE.test(readFileSync(file, "utf8")), file).toBe(false);
  }
  // Task RXc-1: nor the receptionist's code (the refresh is handed the route's client) or the knowledge actions (the member's own session)
  for (const file of [...globSync("src/lib/receptionist/*.ts"), "src/lib/actions/receptionist-knowledge.ts"]) {
    expect(SERVICE_ROLE.test(readFileSync(file, "utf8")), file).toBe(false);
  }
});

// Task F1-3b: the statement worker's service-role uses, pinned as the audit worker's are. The cost and the same-file check go through scopedDb.
const STATEMENT_WORKER_DIRECT_CALLS = [
  "src/lib/funding/statement-server.ts: handed to readOne", // the one claimed read, below
  "src/lib/funding/statement-server.ts: rpc statement_read_claim", // the due read across clients (a lease each; never a client in Deleted)
  "src/lib/funding/statement-server.ts: rpc statement_read_fail", // the held read only (the definer refuses any other)
  "src/lib/funding/statement-server.ts: rpc statement_read_key", // the held read's wrapped key only
  "src/lib/funding/statement-server.ts: rpc statement_read_save", // the held read's own rows only, under its deal's lock
  "src/lib/funding/statement-server.ts: storage (not a literal name)", // the held read's file from the vault bucket, after checkPath
];

test("the statement worker calls the service-role client directly only for the claim, the held read's definers and its file", () => {
  const files = ["src/app/api/statement-worker/route.ts", "src/lib/funding/statement-server.ts"];
  expect(files.flatMap((f) => serviceRoleUses(f, readFileSync(f, "utf8"))).sort()).toEqual(STATEMENT_WORKER_DIRECT_CALLS);
  // the actions act as the member (row-level security and the definers' own checks), never with the service role
  expect(SERVICE_ROLE.test(readFileSync("src/lib/actions/statements.ts", "utf8"))).toBe(false);
});

// Grants Task 5: the grant job worker's service-role uses. The route hands the client to runGrantWorker; the queue's own definers (service
// role only) and each claimed job's handler get it. Each task that adds a handler adds that handler's own lines.
const GRANT_WORKER_DIRECT_CALLS = [
  // Phase 3 Task 31: the re-check's assessment of one application (runAssessment): that application, its client's agency and time zone, its
  // latest check and findings, its workspace's facts and documents, its own briefs, claims and references; the grant's record, rules, award
  // records and research as the agency sees it (grant_profile_visible_items and grant_profile_approved_for name the agency); the agency's own
  // review. One write, through grant_assessment_save.
  "src/lib/grants/assess/run.ts: from clients",
  "src/lib/grants/assess/run.ts: from grant_applications",
  "src/lib/grants/assess/run.ts: from grant_award_links", // whether a linked award record is test data
  "src/lib/grants/assess/run.ts: from grant_brief_claim_refs",
  "src/lib/grants/assess/run.ts: from grant_brief_claims",
  "src/lib/grants/assess/run.ts: from grant_documents", // the workspace's documents (attachments in hand), never a vault listing
  "src/lib/grants/assess/run.ts: from grant_eligibility_checks",
  "src/lib/grants/assess/run.ts: from grant_eligibility_findings",
  "src/lib/grants/assess/run.ts: from grant_facts",
  "src/lib/grants/assess/run.ts: from grant_funder_profiles",
  "src/lib/grants/assess/run.ts: from grant_knowledge_versions", // the versions the research read: origin and freshness
  "src/lib/grants/assess/run.ts: from grant_opportunities",
  "src/lib/grants/assess/run.ts: from grant_requirement_reviews",
  "src/lib/grants/assess/run.ts: from grant_requirements",
  "src/lib/grants/assess/run.ts: from grant_step_signoffs", // Task 33 (carry 1): the client's confirmations of the application's brief
  "src/lib/grants/assess/run.ts: from grant_strategy_briefs",
  "src/lib/grants/assess/run.ts: handed to patternNumbers", // grant_award_pattern_numbers over the grant's links (public numbers)
  "src/lib/grants/assess/run.ts: rpc grant_assessment_save",
  "src/lib/grants/assess/run.ts: rpc grant_profile_approved_for",
  "src/lib/grants/assess/run.ts: rpc grant_profile_current",
  "src/lib/grants/assess/run.ts: rpc grant_profile_visible_items",
  // Task 21: a grant page's detail fetch, once per record per DETAIL_MAX_AGE_HOURS (public records only: the job's key and the record id)
  "src/lib/grants/detail-fetch.ts: from grant_jobs",
  "src/lib/grants/detail-fetch.ts: handed to enqueueGrantJob",
  // Phase 3 Task 51: the writer's page read (readDocumentPages, worker only): grant_page_read_open logs the read and refuses reviewer comments,
  // a disposed document and a past application without permission; then the file from the vault bucket, after checkPath, read in memory
  "src/lib/grants/handoff/packet.ts: rpc grant_page_read_open",
  "src/lib/grants/handoff/packet.ts: storage (not a literal name)",
  // Phase 3 Task 35: one call of a workspace's strategy brief (workflow strategy_brief). It reads its brief and the queue's own rows by dedupe
  // key (the brief's next job, once), writes through the service role's brief writers (reuse, draft, save, fail: P7), records each call's
  // run, and reads the brief's inputs and computes the assessments through the job's own helpers. The spend goes through scopedDb.
  "src/lib/grants/jobs/build-brief.ts: from grant_jobs", // the next call's job, by its dedupe key
  "src/lib/grants/jobs/build-brief.ts: from grant_research_runs", // this brief's calls with no answer (T7-j)
  "src/lib/grants/jobs/build-brief.ts: from grant_research_runs", // this brief's last answered run, for research_run_id
  "src/lib/grants/jobs/build-brief.ts: from grant_strategy_briefs", // the building brief, by the payload's id (its client is the job's)
  "src/lib/grants/jobs/build-brief.ts: handed to addRun",
  "src/lib/grants/jobs/build-brief.ts: handed to enqueueGrantJob", // the next call
  "src/lib/grants/jobs/build-brief.ts: handed to enqueueGrantJob", // a re-check when the assessment fails (as startApplication)
  "src/lib/grants/jobs/build-brief.ts: handed to gatherBriefInputs",
  "src/lib/grants/jobs/build-brief.ts: handed to gatherBriefInputs", // again, after the assessment it needed
  "src/lib/grants/jobs/build-brief.ts: handed to runAssessment", // before the save, when the check has no assessment yet
  "src/lib/grants/jobs/build-brief.ts: handed to runAssessment", // after the save
  "src/lib/grants/jobs/build-brief.ts: rpc grant_brief_draft_put",
  "src/lib/grants/jobs/build-brief.ts: rpc grant_brief_fail",
  "src/lib/grants/jobs/build-brief.ts: rpc grant_brief_reuse",
  "src/lib/grants/jobs/build-brief.ts: rpc grant_brief_save",
  // Phase 4 Task 15: the budget proposal's gate question, run and save, by the budget's own ids (the scope function reads the application's
  // own agency's rules; the run and the save are service role only, and the save refuses a run of another workspace or proposal). Every
  // other call of the handler goes through scopedDb.
  "src/lib/grants/jobs/build-budget.ts: rpc grant_ai_drafting_scope",
  "src/lib/grants/jobs/build-budget.ts: rpc grant_budget_proposal_save",
  "src/lib/grants/jobs/build-budget.ts: rpc grant_writing_run_add",
  // Task 7: the extraction's save, by its run (the definer takes the workspace and document from the run, service role only); and the
  // link's file from the vault bucket, after checkPath. Every other call of the handler goes through its job's client's scopedDb.
  "src/lib/grants/jobs/extract-document.ts: rpc grant_facts_save_extracted",
  "src/lib/grants/jobs/extract-document.ts: storage (not a literal name)",
  // Phase 3 Task 23: a public research step. It reads one shared or agency-owned document version and its sections, the public research
  // cache and the queue's own rows by dedupe key (a version's jobs, whichever client queued them), and writes through the service role's
  // definers only; the paying client's meter and runs go through its scopedDb. The hand-offs are the file's own helpers.
  "src/lib/grants/jobs/extract-section.ts: from grant_jobs", // a batch's section jobs by dedupe key (afterSection)
  "src/lib/grants/jobs/extract-section.ts: from grant_jobs", // the batch's assembly already queued (afterSection)
  "src/lib/grants/jobs/extract-section.ts: from grant_jobs", // the job's own row: when it was queued (queuedAt)
  "src/lib/grants/jobs/extract-section.ts: from grant_jobs", // fix round 1 (M-6): the section's support job queued after this one
  "src/lib/grants/jobs/extract-section.ts: from grant_knowledge_sections", // the version's sections (versionContext)
  "src/lib/grants/jobs/extract-section.ts: from grant_knowledge_versions", // the version and its item's licence (versionContext)
  "src/lib/grants/jobs/extract-section.ts: from grant_research_runs", // fix round 1 (I-2): a section's last run for its text and prompt, any client's (lastFailed)
  "src/lib/grants/jobs/extract-section.ts: handed to addRun", // a cap_reached run (queueExtractBatch)
  "src/lib/grants/jobs/extract-section.ts: handed to addRun", // a call's run
  "src/lib/grants/jobs/extract-section.ts: handed to afterSection", // a section ended with no answer
  "src/lib/grants/jobs/extract-section.ts: handed to afterSection", // an extract answer with no support check due
  "src/lib/grants/jobs/extract-section.ts: handed to afterSection", // a support answer
  "src/lib/grants/jobs/extract-section.ts: handed to afterSection", // fix round 1: a support check that waits for a person (I-2)
  "src/lib/grants/jobs/extract-section.ts: handed to afterSection", // fix round 1: a support job that already ended (M-6)
  "src/lib/grants/jobs/extract-section.ts: handed to cached", // a section's extract answer (readSection)
  "src/lib/grants/jobs/extract-section.ts: handed to cached", // its support answer (readSection)
  "src/lib/grants/jobs/extract-section.ts: handed to enqueueGrantJob", // the final assembly
  "src/lib/grants/jobs/extract-section.ts: handed to enqueueGrantJob", // one extract job a section
  "src/lib/grants/jobs/extract-section.ts: handed to enqueueGrantJob", // a batch's assembly
  "src/lib/grants/jobs/extract-section.ts: handed to enqueueGrantJob", // a section's support job
  // fix round 1 (I-2): whether a step waits for a person: the reserve's extract and support, the job's extract and support, the batch check
  "src/lib/grants/jobs/extract-section.ts: handed to lastFailed",
  "src/lib/grants/jobs/extract-section.ts: handed to lastFailed",
  "src/lib/grants/jobs/extract-section.ts: handed to lastFailed",
  "src/lib/grants/jobs/extract-section.ts: handed to lastFailed",
  "src/lib/grants/jobs/extract-section.ts: handed to lastFailed",
  "src/lib/grants/jobs/extract-section.ts: handed to put", // an answer cached
  "src/lib/grants/jobs/extract-section.ts: handed to put", // the same write tried once more (fix round 1, M-3)
  "src/lib/grants/jobs/extract-section.ts: handed to put", // an answer cached when its run could not be recorded
  "src/lib/grants/jobs/extract-section.ts: handed to queueExtractBatch", // the next batch
  "src/lib/grants/jobs/extract-section.ts: handed to readSection", // the calls not in the cache (sectionsCalls)
  "src/lib/grants/jobs/extract-section.ts: handed to readSection", // the batch check (afterSection)
  "src/lib/grants/jobs/extract-section.ts: handed to readSection", // sectionOutputs
  "src/lib/grants/jobs/extract-section.ts: handed to readSection", // Task 28c (T26 M-4): every section of a version at once (sectionReads)
  "src/lib/grants/jobs/extract-section.ts: handed to readSection", // the extract step's cache
  "src/lib/grants/jobs/extract-section.ts: handed to readSection", // the extract step's new answer
  "src/lib/grants/jobs/extract-section.ts: handed to readSection", // the support step's cache
  "src/lib/grants/jobs/extract-section.ts: handed to sectionsCalls", // queueExtractBatch's reserve
  "src/lib/grants/jobs/extract-section.ts: handed to sectionsCalls", // Task 26: a run's calls not in the cache, for Research this funder's figure (versionCalls)
  "src/lib/grants/jobs/extract-section.ts: handed to versionContext", // queueExtractBatch
  "src/lib/grants/jobs/extract-section.ts: handed to versionContext", // the job
  "src/lib/grants/jobs/extract-section.ts: rpc grant_job_finish", // the job's own end, before the batch check (endFailed)
  "src/lib/grants/jobs/extract-section.ts: rpc grant_research_cache_get",
  "src/lib/grants/jobs/extract-section.ts: rpc grant_research_cache_put",
  "src/lib/grants/jobs/extract-section.ts: rpc grant_research_run_add", // its writer tells owners and admins of a cap_reached run
  // Task 18: the public grant data the syncs write. Every record goes through grant_opportunity_upsert (saveRecord, service role only); a
  // source's own row through sources.ts; the queue through enqueueGrantJob. The reads are of public records only (no client's data).
  "src/lib/grants/jobs/fetch-detail.ts: from grant_opportunities", // the job's one record: its source and source id
  "src/lib/grants/jobs/fetch-detail.ts: handed to saveRecord",
  "src/lib/grants/jobs/fetch-detail.ts: handed to sourceCloseDefault",
  "src/lib/grants/jobs/fetch-detail.ts: rpc grant_opportunity_source_missing", // fix round 3 (I-A): Grants.gov's answer that it has no such record, the service role's only
  // Phase 3 Task 7: official documents. Public data and shared or agency-owned knowledge rows only, written through the service role's
  // definers (grant_knowledge_item_auto, grant_knowledge_version_save, grant_knowledge_item_checked); the reads are the job's one grant or
  // item and the approved sources' allowed hosts; the queue through enqueueGrantJob. FR-2 (security review L-1, L-2): the fetch options carry the
  // client to fetchOfficial for each request's host turn (grant_host_turn) and to the robots read of each hop (robotsOf, fix round 1)
  "src/lib/grants/jobs/fetch-official-document.ts: ShorthandPropertyAssignment", // FR-2 L-1: the fetch options ({ admin, ... }), for the host turns
  "src/lib/grants/jobs/fetch-official-document.ts: from grant_knowledge_items", // the job's one item and its current version's ETag
  "src/lib/grants/jobs/fetch-official-document.ts: from grant_opportunities", // the job's one grant: its page, attachments and linked page
  "src/lib/grants/jobs/fetch-official-document.ts: from grant_sources", // the approved sources' allowed hosts
  "src/lib/grants/jobs/fetch-official-document.ts: handed to enqueueGrantJob", // one fetch job per registered item
  "src/lib/grants/jobs/fetch-official-document.ts: handed to queueExtractBatch", // Task 23: a read version's batch 0, for the job's client
  "src/lib/grants/jobs/fetch-official-document.ts: handed to queueExtractBatch", // fix round 1 (T24-c): its funder's documents' batch 0, for the asking client
  "src/lib/grants/jobs/fetch-official-document.ts: handed to registerDocuments", // the { opportunity_id } payload, below
  "src/lib/grants/jobs/fetch-official-document.ts: handed to researchDocuments", // the grant's funder chain's reviewed documents, less the replaced ones research skips
  "src/lib/grants/jobs/fetch-official-document.ts: rpc grant_knowledge_item_auto",
  "src/lib/grants/jobs/fetch-official-document.ts: rpc grant_knowledge_item_checked",
  "src/lib/grants/jobs/fetch-official-document.ts: rpc grant_knowledge_version_save",
  "src/lib/grants/jobs/fetch-official-document.ts: rpc grant_source_usable", // GR029's gate, before any request
  "src/lib/grants/jobs/handlers.ts: rpc grant_facts_expire", // the daily expiry (service role only; it tells each workspace's people)
  // Phase 3 Task 24: a public research step, as extract_section. It reads the job's one grant, its shared or own-agency documents and their
  // stored answers (Task 23's helpers), the awards linked to it and its listings, its award sync's jobs and the queue's own rows, and writes
  // through the service role's definers only; the paying client's meter, limit and blind runs go through its scopedDb.
  "src/lib/grants/jobs/infer-profile.ts: from grant_award_listings", // the grant's listings whose award details are done (awardsSyncing)
  "src/lib/grants/jobs/infer-profile.ts: from grant_award_listings", // when they were read (as_of)
  "src/lib/grants/jobs/infer-profile.ts: from grant_awards", // whether a linked award is test data (the profile's origin)
  "src/lib/grants/jobs/infer-profile.ts: from grant_funder_profiles", // the grant's current version, whose analysis may be carried (T24-b)
  "src/lib/grants/jobs/infer-profile.ts: from grant_funder_profiles", // Task 26 carry 5: the grant's versions, for the build a carried analysis came from
  "src/lib/grants/jobs/infer-profile.ts: from grant_funder_profiles", // Task 28b fix round 4: the versions the grant's current research read (researchDocuments)
  "src/lib/grants/jobs/infer-profile.ts: from grant_jobs", // a listing's award sync still queued or running (awardsSyncing)
  "src/lib/grants/jobs/infer-profile.ts: from grant_jobs", // the job's own row: when it was queued (queuedAt)
  "src/lib/grants/jobs/infer-profile.ts: from grant_jobs", // ruling G3B-d: the grant's extract and support jobs still queued or running, which a final waits for (stillReading)
  "src/lib/grants/jobs/infer-profile.ts: from grant_knowledge_items", // the grant's own documents and their current versions (researchVersions)
  "src/lib/grants/jobs/infer-profile.ts: from grant_knowledge_items", // its funder chain's reviewed documents (researchVersions, T24-c)
  "src/lib/grants/jobs/infer-profile.ts: from grant_knowledge_sections", // fix round 2 (T24-d): the sections of a funder document's version this grant read (keepRead)
  "src/lib/grants/jobs/infer-profile.ts: from grant_knowledge_versions", // the versions of a funder document this grant's current profile read (keepRead)
  "src/lib/grants/jobs/infer-profile.ts: from grant_knowledge_versions", // Task 28b fix round 4: the successors a version of which the grant's research read (researchDocuments)
  "src/lib/grants/jobs/infer-profile.ts: from grant_opportunities", // the job's one grant
  "src/lib/grants/jobs/infer-profile.ts: from grant_profile_items", // the current version's statements, carried forward (T24-b)
  "src/lib/grants/jobs/infer-profile.ts: from grant_profile_items", // Task 26 carry 5: an earlier version's statements, to key its analysis answer
  "src/lib/grants/jobs/infer-profile.ts: from grant_research_runs", // the last analysis run for these inputs, any client's (lastFailed)
  "src/lib/grants/jobs/infer-profile.ts: handed to addRun",
  "src/lib/grants/jobs/infer-profile.ts: handed to analysisDropped", // Task 26 carry 5: the removed count of a carried analysis
  "src/lib/grants/jobs/infer-profile.ts: handed to awardsSyncing",
  "src/lib/grants/jobs/infer-profile.ts: handed to cached", // the analysis answer
  "src/lib/grants/jobs/infer-profile.ts: handed to cached", // Task 26 carry 5: the analysis answer a carried analysis came from
  "src/lib/grants/jobs/infer-profile.ts: handed to computePatterns", // grant_award_pattern_numbers over every linked award
  "src/lib/grants/jobs/infer-profile.ts: handed to currentVersion",
  "src/lib/grants/jobs/infer-profile.ts: handed to keepRead", // a funder document not wholly read for the grant yet (T24-d)
  "src/lib/grants/jobs/infer-profile.ts: handed to put", // an answer cached when its run could not be recorded
  "src/lib/grants/jobs/infer-profile.ts: handed to put", // an answer cached
  "src/lib/grants/jobs/infer-profile.ts: handed to put", // the same write tried once more
  "src/lib/grants/jobs/infer-profile.ts: handed to readDocuments",
  "src/lib/grants/jobs/infer-profile.ts: handed to researchDocuments", // readDocuments
  "src/lib/grants/jobs/infer-profile.ts: handed to researchVersions", // researchDocuments
  "src/lib/grants/jobs/infer-profile.ts: handed to sectionReads", // Task 28c (T26 M-4): each section's stored answers at once, once (researchDocuments)
  "src/lib/grants/jobs/infer-profile.ts: handed to stillReading", // ruling G3B-d: its one read is pinned above
  "src/lib/grants/jobs/infer-profile.ts: handed to versionContext",
  "src/lib/grants/jobs/infer-profile.ts: rpc grant_funder_chain", // the funder and every funder above it (researchVersions)
  "src/lib/grants/jobs/infer-profile.ts: rpc grant_funder_of",
  "src/lib/grants/jobs/infer-profile.ts: rpc grant_infer_begin", // one assembly of a grant at a time (T24-a, I-2)
  "src/lib/grants/jobs/infer-profile.ts: rpc grant_job_finish", // the job ends done with its code (cap_reached, not_retried)
  "src/lib/grants/jobs/infer-profile.ts: rpc grant_job_requeue", // the job ends and its copy waits, in one transaction (T24-a)
  "src/lib/grants/jobs/infer-profile.ts: rpc grant_profile_save",
  "src/lib/grants/jobs/queue.ts: rpc grant_job_enqueue", // enqueueGrantJob, for the server code that queues a job
  // Task 20: one application's re-check (runCheck reads that application's own rows and the public record, and saves through
  // grant_check_save), or a changed record's fan-out to its open applications (one job each, for its own client)
  "src/lib/grants/jobs/recheck.ts: handed to runAssessment", // Phase 3 Task 31: then the same application's assessment
  "src/lib/grants/jobs/recheck.ts: handed to runCheck",
  "src/lib/grants/jobs/recheck.ts: rpc grant_recheck_fanout",
  // Phase 4 Task 17: the review result's run and save, by the round's own ids (both service role only; grant_review_save takes the
  // workspace from the round and checks the run is that round's and that result's). Every other call of the handler goes through scopedDb.
  "src/lib/grants/jobs/review-proposal.ts: rpc grant_review_save",
  "src/lib/grants/jobs/review-proposal.ts: rpc grant_writing_run_add",
  // Phase 3 Task 13: public award records only (no client's data). Awards, their funders and listings are written through the service role's
  // definers (grant_award_upsert, grant_award_enrich, grant_award_listing_done, grant_funder_upsert, grant_funder_code_set); the reads are
  // the listing's awards still to read in full, the funder codes and names a page's agencies need, and the job's own start (its claim, on the
  // database's clock); the queue through enqueueGrantJob, the sources' state through sources.ts
  "src/lib/grants/jobs/sync-awards.ts: from grant_awards", // the listing's awards not yet read in full, after the cursor
  "src/lib/grants/jobs/sync-awards.ts: from grant_funder_codes", // the USAspending codes a page's agencies already have
  "src/lib/grants/jobs/sync-awards.ts: from grant_funders", // a funder of the same name for an agency with no code yet
  "src/lib/grants/jobs/sync-awards.ts: from grant_jobs", // the first list job's own started_at: the pass's start (carry 1)
  "src/lib/grants/jobs/sync-awards.ts: handed to enqueueGrantJob", // the next step of the listing
  "src/lib/grants/jobs/sync-awards.ts: handed to seedAwardFunders", // a page's agencies (carry 8)
  "src/lib/grants/jobs/sync-awards.ts: handed to setSourceState", // an addition source read: available
  "src/lib/grants/jobs/sync-awards.ts: handed to setSourceState", // the listing done: USAspending available
  "src/lib/grants/jobs/sync-awards.ts: handed to sourceFailed", // an addition source's failure
  "src/lib/grants/jobs/sync-awards.ts: handed to sourceFailed", // a failed list page
  "src/lib/grants/jobs/sync-awards.ts: handed to sourceFailed", // a page whose every record was refused
  "src/lib/grants/jobs/sync-awards.ts: handed to sourceFailed", // a failed detail
  "src/lib/grants/jobs/sync-awards.ts: handed to usable", // an addition source's approval
  "src/lib/grants/jobs/sync-awards.ts: handed to usable", // USAspending's approval, before any request
  "src/lib/grants/jobs/sync-awards.ts: rpc grant_award_enrich",
  "src/lib/grants/jobs/sync-awards.ts: rpc grant_award_enrich_due", // the enrich step's awards
  "src/lib/grants/jobs/sync-awards.ts: rpc grant_award_enrich_due", // whether the detail step's end goes on to enrich
  "src/lib/grants/jobs/sync-awards.ts: rpc grant_award_listing_done",
  "src/lib/grants/jobs/sync-awards.ts: rpc grant_award_upsert", // a list page's record
  "src/lib/grants/jobs/sync-awards.ts: rpc grant_award_upsert", // an award's detail
  "src/lib/grants/jobs/sync-awards.ts: rpc grant_funder_code_set",
  "src/lib/grants/jobs/sync-awards.ts: rpc grant_funder_upsert",
  "src/lib/grants/jobs/sync-awards.ts: rpc grant_source_usable", // GR029's gate (usable)
  // Phase 3 Task 45: one California Grants Portal page; the public records it writes go through saveRecord, their details through the
  // service-role grant_program_details_set (ruling T45-a)
  "src/lib/grants/jobs/sync-ca-portal.ts: handed to enqueueGrantJob", // the next page, a second later
  "src/lib/grants/jobs/sync-ca-portal.ts: handed to markSeen", // fix round 5 (review-fix4.md I-A): the page's ids, seen by the run
  "src/lib/grants/jobs/sync-ca-portal.ts: handed to runSucceeded", // the last page: available (fix round 5, m-A: unless it listed nothing)
  "src/lib/grants/jobs/sync-ca-portal.ts: handed to saveRecord",
  "src/lib/grants/jobs/sync-ca-portal.ts: handed to sourceFailed", // a failed page
  "src/lib/grants/jobs/sync-ca-portal.ts: handed to sourceFailed", // a page whose every row was refused
  "src/lib/grants/jobs/sync-ca-portal.ts: handed to sourceFailed", // fix round 1 (M-7): too_many_pages
  "src/lib/grants/jobs/sync-ca-portal.ts: handed to totalChanged", // fix round 5 (m-A), round 6 (ruling 5): a total that changed after page 0, read again once
  "src/lib/grants/jobs/sync-ca-portal.ts: rpc grant_program_details_set", // a stored row's program details
  "src/lib/grants/jobs/sync-ca-portal.ts: rpc grant_source_usable", // GR029's gate, before any request
  "src/lib/grants/jobs/sync-grants-gov.ts: from grant_funder_codes", // Task 4 (P3): seedFunders reads the codes it already has
  "src/lib/grants/jobs/sync-grants-gov.ts: from grant_opportunities", // the last page: public Grants.gov records this run did not see
  "src/lib/grants/jobs/sync-grants-gov.ts: handed to enqueueGrantJob", // a changed record's re-check (saveRecord)
  "src/lib/grants/jobs/sync-grants-gov.ts: handed to enqueueGrantJob", // the next page
  "src/lib/grants/jobs/sync-grants-gov.ts: handed to enqueueGrantJob", // a missing record's detail fetch
  "src/lib/grants/jobs/sync-grants-gov.ts: handed to savePage", // a page's records (saveRecord each)
  "src/lib/grants/jobs/sync-grants-gov.ts: handed to saveRecord",
  "src/lib/grants/jobs/sync-grants-gov.ts: handed to seedFunders", // Task 4 (P3): a page's agency codes
  "src/lib/grants/jobs/sync-grants-gov.ts: handed to setSourceState",
  "src/lib/grants/jobs/sync-grants-gov.ts: handed to sourceCloseDefault",
  "src/lib/grants/jobs/sync-grants-gov.ts: handed to sourceFailed", // a failed search
  "src/lib/grants/jobs/sync-grants-gov.ts: handed to sourceFailed", // a page whose every record was refused (fix round 1)
  "src/lib/grants/jobs/sync-grants-gov.ts: handed to sourceRecords",
  // fix wave B (F-B1): the last page's records to read in full, within the day's budget (the definer queues them; service role only)
  "src/lib/grants/jobs/sync-grants-gov.ts: rpc grant_detail_fetches_queue",
  // Task 4 (P3): the funders a page's agency codes name (seedFunders: the codes read, the funder and its code written by the service-role definers)
  "src/lib/grants/jobs/sync-grants-gov.ts: rpc grant_funder_code_set",
  "src/lib/grants/jobs/sync-grants-gov.ts: rpc grant_funder_upsert",
  "src/lib/grants/jobs/sync-grants-gov.ts: rpc grant_opportunity_upsert", // the worker's only record writer (saveRecord)
  "src/lib/grants/jobs/sync-sam.ts: handed to markSeen", // fix round 5 (review-fix4.md I-A): the page's ids, seen by the run
  "src/lib/grants/jobs/sync-sam.ts: handed to runSucceeded", // the run's end: available (fix round 5, m-A: unless it listed nothing)
  "src/lib/grants/jobs/sync-sam.ts: handed to savePage",
  "src/lib/grants/jobs/sync-sam.ts: handed to setSourceState", // no key: unavailable
  "src/lib/grants/jobs/sync-sam.ts: handed to sourceFailed", // too_many_pages (fix round 1)
  "src/lib/grants/jobs/sync-sam.ts: handed to sourceFailed", // a failed page
  "src/lib/grants/jobs/sync-sam.ts: handed to sourceFailed", // a page whose every listing was refused (fix round 1)
  "src/lib/grants/jobs/sync-sam.ts: handed to sourceFailed", // fix round 6 (review-fix5.md m-1): a page count that does not fit the total
  "src/lib/grants/jobs/sync-sam.ts: handed to totalChanged", // fix round 6 (m-1, ruling 5): a total that changed after page 1, read again once
  // Phase 3 Task 50: the page, its last read's address and the sources' hosts read, then the check written (its writer flags the program).
  // FR-2 L-1: each request's host turn (grant_host_turn), the page's here, the robots read's and a redirect's through the fetch options
  "src/lib/grants/jobs/watch-page.ts: ShorthandPropertyAssignment", // the fetch options ({ admin, ... }), for the host turns
  "src/lib/grants/jobs/watch-page.ts: from grant_source_checks",
  "src/lib/grants/jobs/watch-page.ts: from grant_sources",
  "src/lib/grants/jobs/watch-page.ts: from grant_watched_pages",
  "src/lib/grants/jobs/watch-page.ts: handed to hostTurn", // the page's turn: 10 s, or the site's Crawl-delay
  "src/lib/grants/jobs/watch-page.ts: rpc grant_source_check_save",
  "src/lib/grants/jobs/worker.ts: ShorthandPropertyAssignment", // the handler's context ({ admin, deadline }) for the job it claimed
  "src/lib/grants/jobs/worker.ts: handed to runOne", // the one claimed job, below
  "src/lib/grants/jobs/worker.ts: rpc grant_job_finish", // the claimed job's end only (a job not running is left as it is)
  "src/lib/grants/jobs/worker.ts: rpc grant_jobs_claim", // due jobs across clients (skip locked, a 6-minute lock; never a client in Deleted)
  // Phase 4 Task 6: the plan notes' run and save, by the section's own ids (both service role only; grant_plan_notes_save takes the
  // workspace from the section and checks the run is that section's). Every other call of the handler goes through scopedDb.
  "src/lib/grants/jobs/write-outline.ts: rpc grant_plan_notes_save",
  "src/lib/grants/jobs/write-outline.ts: rpc grant_writing_run_add",
  // Phase 4 Task 10: the section draft's gate question, run and save, by the section's own ids (the scope function reads the application's
  // own agency's rules; the run and the save are service role only, and the save takes the workspace from the section and checks the run
  // is that section's). Every other call of the handler goes through scopedDb.
  "src/lib/grants/jobs/write-section.ts: rpc grant_ai_drafting_scope",
  "src/lib/grants/jobs/write-section.ts: rpc grant_section_version_save_model",
  "src/lib/grants/jobs/write-section.ts: rpc grant_writing_run_add",
  // FR-2 L-1: the fetcher's host turns, shared by every worker (grant_host_turn: a host name and a gap in, a wait out; no client data)
  "src/lib/grants/knowledge/fetch.ts: handed to hostTurn", // fetchOfficial: each hop's turn, unless the caller took the first
  "src/lib/grants/knowledge/fetch.ts: handed to hostTurn", // robotsOf: the robots read's turn
  "src/lib/grants/knowledge/fetch.ts: rpc grant_host_turn",
  // Phase 5
  // Task 4 (D5-6): a version's stored object from the vault bucket, at the path registerVersion read through scopedDb and checked (checkPath)
  "src/lib/grants/ops/fingerprint.ts: storage (not a literal name)",
  // Bridge B4: fingerprinted (Task 4's, moved here from grant-versions.ts): the version's stored object hashed, and its hash recorded for that version
  "src/lib/grants/ops/version-file.ts: handed to fingerprintStoredObject",
  "src/lib/grants/ops/version-file.ts: rpc grant_version_fingerprint_set",
  // Task 26 (fix round 1, I-1): the Funder research page's progress (loadResearchProgress), after the member's own session read the client and
  // the grant; it writes nothing
  "src/lib/grants/progress.ts: from grant_knowledge_items", // the grant's own documents with a read version, for the documents not read yet in the figure
  "src/lib/grants/progress.ts: from grant_research_runs", // this client's newest answered or capped run on the grant (paused at the limit)
  "src/lib/grants/progress.ts: handed to lastFailed", // Task 28c (T26 M-6): the last extract run of each research section with no answer, any client's ("Could not read this section")
  "src/lib/grants/progress.ts: handed to researchDocuments", // the versions the grant's research reads (shared, or the grant's own agency's), their readable sections and stored answers
  "src/lib/grants/progress.ts: handed to versionCalls", // owners and admins only: every call of the run not in the cache, for the figure (from the reads researchDocuments made)
  // Phase 3 Task 35: a brief's inputs (gatherBriefInputs), for the build_brief job only: one application, its client's agency and workspace,
  // the grant and its research as that agency sees it (grant_profile_visible_items, grant_profile_approved_for), the check, the workspace's
  // facts, the approved rules, the award records and patterns, the AI rule (grant_ai_drafting_scope) and the newest assessment. It writes nothing.
  "src/lib/grants/research/brief.ts: from clients",
  "src/lib/grants/research/brief.ts: from grant_applications",
  "src/lib/grants/research/brief.ts: from grant_assessments",
  "src/lib/grants/research/brief.ts: from grant_award_links",
  "src/lib/grants/research/brief.ts: from grant_documents", // Task 42c: the workspace's documents (kinds in hand), never a vault listing
  "src/lib/grants/research/brief.ts: from grant_eligibility_checks",
  "src/lib/grants/research/brief.ts: from grant_eligibility_findings",
  "src/lib/grants/research/brief.ts: from grant_facts",
  "src/lib/grants/research/brief.ts: from grant_funder_profiles",
  "src/lib/grants/research/brief.ts: from grant_funders",
  "src/lib/grants/research/brief.ts: from grant_knowledge_sections", // the sections of the versions the research read, with their text
  "src/lib/grants/research/brief.ts: from grant_knowledge_sections", // the sections the statements cite, for their citations
  "src/lib/grants/research/brief.ts: from grant_knowledge_versions",
  "src/lib/grants/research/brief.ts: from grant_opportunities",
  "src/lib/grants/research/brief.ts: from grant_program_details", // Task 43a (G3C-c): whether the program says funds are limited, for the funds risk
  "src/lib/grants/research/brief.ts: from grant_requirements",
  "src/lib/grants/research/brief.ts: from grant_settings", // Task 47 (spec §12.6): what the application's agency sells, for the services risk
  "src/lib/grants/research/brief.ts: handed to patternNumbers", // grant_award_pattern_numbers over the grant's links (public numbers)
  "src/lib/grants/research/brief.ts: rpc grant_ai_drafting_scope",
  "src/lib/grants/research/brief.ts: rpc grant_funder_chain",
  "src/lib/grants/research/brief.ts: rpc grant_funder_of",
  "src/lib/grants/research/brief.ts: rpc grant_profile_approved_for",
  "src/lib/grants/research/brief.ts: rpc grant_profile_current",
  "src/lib/grants/research/brief.ts: rpc grant_profile_visible_items",
  // Task 18: the sources' helpers, handed the worker's client by the sync handlers (grant_sources is the service role's to write)
  "src/lib/grants/sources.ts: from grant_opportunities", // a source's record count
  "src/lib/grants/sources.ts: from grant_opportunities", // fix round 6 (review-fix5.md m-2): runSucceeded, the records stored before the run, and those it listed
  "src/lib/grants/sources.ts: from grant_sources", // its state (setSourceState)
  "src/lib/grants/sources.ts: from grant_sources", // its cited default closing time (sourceCloseDefault)
  "src/lib/grants/sources.ts: from grant_sources", // fix round 7 (review-fix6.md I-1): runSucceeded, the last successful run's end (last_success_at)
  "src/lib/grants/sources.ts: handed to enqueueGrantJob", // fix round 6 (ruling 5): totalChanged, the run read again an hour later
  "src/lib/grants/sources.ts: handed to setSourceState", // runSucceeded (fix round 5): available
  "src/lib/grants/sources.ts: handed to setSourceState", // sourceFailed
  "src/lib/grants/sources.ts: handed to sourceFailed", // runSucceeded (fix round 5, m-A): a run that listed nothing
  "src/lib/grants/sources.ts: handed to sourceFailed", // runSucceeded (fix round 6, m-2): a run that listed none of the stored records
  "src/lib/grants/sources.ts: handed to sourceFailed", // totalChanged (fix round 6, ruling 5)
  "src/lib/grants/sources.ts: handed to sourceRecords", // runSucceeded: the count, and whether any are stored
  "src/lib/grants/sources.ts: handed to totalChanged", // fix round 7 (review-fix6.md m-3): runSucceeded, the portal's empty first page read again once
  "src/lib/grants/sources.ts: rpc grant_opportunities_seen", // fix round 5 (review-fix4.md I-A): markSeen, the service role's only
  // Phase 4 Task 22 (contract §12 C-2): the client package stored once, by its export's own id: the sealed file into the vault bucket at the
  // path the begin gave (putSealed, after checkPath), and the two definers (service role only), which take the client, workspace and company
  // from the export row, refuse test data (GR102) and bytes of another hash, and store a package once
  "src/lib/grants/writer/export/store.ts: handed to putSealed",
  "src/lib/grants/writer/export/store.ts: rpc grant_export_store",
  "src/lib/grants/writer/export/store.ts: rpc grant_export_store_begin",
];

test("the grant job worker calls the service-role client directly only for the queue's definers and hands it only to the job's handler", () => {
  // fix wave B (carry): every file under src/lib/grants, not only jobs/*.ts, so a new service-role use anywhere there needs its own line
  const files = ["src/app/api/grants/worker/route.ts", ...globSync("src/lib/grants/**/*.ts").map((f) => f.replaceAll("\\", "/"))];
  expect(files.flatMap((f) => serviceRoleUses(f, readFileSync(f, "utf8"))).sort()).toEqual(GRANT_WORKER_DIRECT_CALLS);
});

// Phase 4 Task 26c (ruling T26a-c): the take reaches the service role in one place, takeResearch, through scopedDb, after the member's
// session read the packet; and both actions that call it read the application with the member's own session first
test("grant writing (Task 26c): the take runs through scopedDb after the member's own reads, in startWriting and takeNewResearch", () => {
  const text = readFileSync("src/lib/actions/grant-writing.ts", "utf8");
  const body = (name: string) => {
    const start = text.indexOf(`function ${name}(`);
    return text.slice(start, start + text.slice(start).search(/\r?\n\}\r?\n/));
  };
  expect(text.match(/createAdminSupabase\(\)/g)).toHaveLength(1);
  const take = body("takeResearch");
  expect(take).toMatch(/scopedDb\(createAdminSupabase\(\), clientId\)\.rpc\("grant_writer_input_take"/);
  expect(take.indexOf("phase3Source.take(supabase, applicationId)")).toBeGreaterThan(-1);
  expect(take.indexOf("phase3Source.take(supabase, applicationId)")).toBeLessThan(take.indexOf("createAdminSupabase()"));
  expect(text.match(/\btakeResearch\(/g)).toHaveLength(3); // its definition and the two actions' calls
  for (const [name, first] of [["startWriting", "await reachable(supabase,"], ["takeNewResearch", "await proposalOf(supabase,"]] as const) {
    const b = body(name);
    expect(b.indexOf(first), name).toBeGreaterThan(-1);
    expect(b.indexOf(first), name).toBeLessThan(b.indexOf("takeResearch("));
  }
});

// Phase 4 final merge fix round 1 (ruling M-g): the four actions that queue model work ask the AI switches once each, after the member's own
// session reached the record and before anything is queued
test("the grant writer's request actions ask the AI switches after the member's own reads and before they queue", () => {
  expect(readFileSync("src/lib/actions/grant-ai-on.ts", "utf8")).toContain('scopedDb(createAdminSupabase(), clientId).rpc("ai_step_facts", {})');
  const bodies = globSync("src/**/*.{ts,tsx}").map((f) => f.replaceAll("\\", "/")).filter((f) => f !== "src/lib/actions/grant-ai-on.ts")
    .flatMap((f) => readFileSync(f, "utf8").split(/(?=^export async function )/m).filter((b) => b.includes("requireAiOn(")));
  expect(bodies.map((b) => /^export async function (\w+)/.exec(b)?.[1]).sort()).toEqual(["requestBudgetProposal", "requestPlanNotes", "requestReview", "requestSectionWrite"]);
  for (const b of bodies) {
    const asked = b.indexOf("await requireAiOn(data.client_id)");
    expect(b.search(/await (?:proposalOf|budgetOf)\(supabase, data\.client_id/)).toBeLessThan(asked);
    expect(b.search(/await (?:proposalOf|budgetOf)\(supabase, data\.client_id/)).toBeGreaterThan(-1);
    expect(asked).toBeLessThan(b.indexOf("await supabase.rpc("));
  }
}, 30_000);

// Task RXc-2: the knowledge gaps' one writer, receptionist_gap_add (service role only, revoked from members), is named in one place, gaps.ts's
// noteGap, through the scopedDb its caller hands in (Auto-pilot's own client's; a call's session's, RXa-3b's driver); the definer checks the
// session and its generation, or the text, of that client again. No new direct call on the service-role client.
test("receptionist_gap_add is called only from the gap writer, through the scopedDb it is handed", () => {
  const mentions = globSync("src/**/*.{ts,tsx}").map((f) => f.replaceAll("\\", "/")).filter((f) => f !== "src/lib/database.types.ts")
    .flatMap((f) => (readFileSync(f, "utf8").match(/\b\w+\.rpc\("receptionist_gap_add"|receptionist_gap_add/g) ?? []).map((m) => `${f}: ${m}`));
  expect(mentions).toEqual(['src/lib/receptionist/gaps.ts: db.rpc("receptionist_gap_add"']);
  expect(SERVICE_ROLE.test(readFileSync("src/lib/receptionist/gaps.ts", "utf8"))).toBe(false);
}, 30_000);

// Task R6a-3 (EN428 C2): the lead engine's audit entry points are the service role's only (revoked from members). Each is called in one place,
// server.ts, through a scopedDb its caller hands in (`db.rpc`), never on the service-role client itself.
// Task R6a-5 (review m9): business_audit_light_claim, the light audit's site checks read through the finder's reader.
const AUDIT_ENGINE_ENTRY_POINTS = ["business_audit_findings_v2_for_worker", "business_audit_light_claim", "business_audit_light_start", "business_audit_reply_start"];

test("the lead engine's audit entry points are called only from the audit's server file, through scopedDb", () => {
  const callers = globSync("src/**/*.{ts,tsx}").map((f) => f.replaceAll("\\", "/")).filter((f) => f !== "src/lib/database.types.ts")
    .flatMap((f) => {
      const text = readFileSync(f, "utf8");
      return AUDIT_ENGINE_ENTRY_POINTS.flatMap((name) => (text.match(new RegExp(`\\b(\\w+)\\.rpc\\("${name}"`, "g")) ?? []).map((call) => `${f}: ${call}`));
    });
  expect(callers.sort()).toEqual(AUDIT_ENGINE_ENTRY_POINTS.map((name) => `src/lib/business-audit/server.ts: db.rpc("${name}"`));
}, 30_000); // reads every src file, as the allow-list test does

// Task RXb-3: the receptionist's field write and workflow start (service role only, revoked from members) are named in one place, its live
// executors, through the scopedDb the session hands in (the socket's driver, RXa-3b, makes it for the session's own client; the definers
// check the session, its generation and its client again). The receptionist's tools file never holds the service role itself, and reads
// only the client's field definitions through that scopedDb. Task RXb-1: the times and the booking (receptionist_find_times,
// receptionist_book) the same way, for the same reason.
test("receptionist_field_set, receptionist_workflow_start, receptionist_find_times and receptionist_book are called only from the receptionist's live executors, through the session's scopedDb", () => {
  const files = globSync("src/**/*.{ts,tsx}").map((f) => f.replaceAll("\\", "/")).filter((f) => f !== "src/lib/database.types.ts");
  for (const name of ["receptionist_field_set", "receptionist_workflow_start", "receptionist_find_times", "receptionist_book"]) {
    const mentions = files.flatMap((f) => (readFileSync(f, "utf8").match(new RegExp(`\\b\\w+\\.rpc\\("${name}"|${name}`, "g")) ?? []).map((m) => `${f}: ${m}`));
    expect(mentions).toEqual([`src/lib/receptionist/tools.ts: db.rpc("${name}"`]);
  }
  const tools = readFileSync("src/lib/receptionist/tools.ts", "utf8");
  expect(SERVICE_ROLE.test(tools)).toBe(false);
  expect(tools.match(/\.select\("[a-z_]+"/g)).toEqual(['.select("field_definitions"']);
}, 30_000);

// Task RXb-2: the receptionist's text on a call (receptionist_text_begin records the yes and names the link; receptionist_text_held makes the
// team task; both service role only, revoked from members) is named in one place, its live text tool, through the session's scopedDb (the
// definers check the session, its generation and its client again); the text itself goes through the one-off path with that scopedDb. The
// file never holds the service role, and reads only the client's sending rules through that scopedDb. The public consent page reads its
// one definer (receptionist_texts_page) through src/lib/booking/texts-page.ts only, as the booking page reads its own.
test("receptionist_text_begin and receptionist_text_held are called only from the receptionist's live text tool, through the session's scopedDb", () => {
  const files = globSync("src/**/*.{ts,tsx}").map((f) => f.replaceAll("\\", "/")).filter((f) => f !== "src/lib/database.types.ts");
  for (const name of ["receptionist_text_begin", "receptionist_text_held"]) {
    const mentions = files.flatMap((f) => (readFileSync(f, "utf8").match(new RegExp(`\\b\\w+\\.rpc\\("${name}"|${name}`, "g")) ?? []).map((m) => `${f}: ${m}`));
    expect(mentions).toEqual([`src/lib/receptionist/texts.ts: db.rpc("${name}"`]);
  }
  const texts = readFileSync("src/lib/receptionist/texts.ts", "utf8");
  expect(SERVICE_ROLE.test(texts)).toBe(false);
  expect(texts.match(/\.select\("[a-z_]+"/g)).toEqual(['.select("messaging_settings"']);
  const page = files.filter((f) => f.startsWith("src/app/(public)/b/[client]/texts/")).sort();
  expect(page).toEqual(["src/app/(public)/b/[client]/texts/not-found.tsx", "src/app/(public)/b/[client]/texts/page.tsx"]);
  for (const f of page) expect(SERVICE_ROLE.test(readFileSync(f, "utf8")), f).toBe(false);
  const file = "src/lib/booking/texts-page.ts";
  expect(serviceRoleUses(file, readFileSync(file, "utf8"))).toEqual(["src/lib/booking/texts-page.ts: rpc receptionist_texts_page"]);
}, 30_000);

// Task R6b-1 (EN428 C4, C5): outreach_check_save, the checks' one writer (service role only, revoked from members), is named in one place,
// the checks seam's saveCheck, through the scopedDb its caller hands in; buildFactSheet reads through that scopedDb too (no admin client).
test("outreach_check_save is called only from the checks seam, through scopedDb", () => {
  const mentions = globSync("src/**/*.{ts,tsx}").map((f) => f.replaceAll("\\", "/")).filter((f) => f !== "src/lib/database.types.ts")
    .flatMap((f) => (readFileSync(f, "utf8").match(/\b\w+\.rpc\("outreach_check_save"|outreach_check_save/g) ?? []).map((m) => `${f}: ${m}`));
  expect(mentions).toEqual(['src/lib/outreach/checks-pipeline.ts: db.rpc("outreach_check_save"']);
}, 30_000);

// Task R6b-2: the new service-role functions are named in one place each, through the scopedDb the caller hands in: the senders' names in the
// outreach writer's context, the win-back start in startWinback. Start win-back reaches the service role once, after requireClientAdmin.
// Fix round 1 (EN450 I1): a draft's model calls are read, taken and settled by the writer only.
test("outreach_senders, the draft calls and winback_start are called only from their one file, through scopedDb", () => {
  const files = globSync("src/**/*.{ts,tsx}").map((f) => f.replaceAll("\\", "/")).filter((f) => f !== "src/lib/database.types.ts");
  const writer = "src/lib/automation/outreach-draft.ts";
  for (const [name, at] of [["outreach_senders", writer], ["outreach_draft_calls", writer], ["outreach_draft_call_take", writer], ["outreach_draft_call_settle", writer],
                            ["winback_start", "src/lib/automation/winback-start.ts"]]) {
    const mentions = files.flatMap((f) => (readFileSync(f, "utf8").match(new RegExp(`\\b\\w+\\.rpc\\("${name}"|${name}`, "g")) ?? []).map((m) => `${f}: ${m}`));
    expect(mentions).toEqual([`${at}: db.rpc("${name}"`]);
  }
  const action = readFileSync("src/lib/actions/winback.ts", "utf8");
  expect(action.match(/createAdminSupabase\(\)/g)).toHaveLength(1);
  expect(action).toMatch(/scopedDb\(createAdminSupabase\(\), data\.client_id\)/);
  expect(action.indexOf("requireClientAdmin(supabase, userId, data.client_id)")).toBeGreaterThan(-1);
  expect(action.indexOf("requireClientAdmin(supabase, userId, data.client_id)")).toBeLessThan(action.indexOf("createAdminSupabase()"));
}, 30_000);

// Task R6c-2: the sending setup's service-role functions are named in one place each, through a scopedDb: a domain's record check saved by
// the Sending actions (once, after requireClientAdmin in each action that checks), a mailbox's token and connection by the mailbox seam (the
// OAuth callback hands it its scopedDb), the token read by the sender there too.
test("sender_domain_checked and a mailbox's token and connection are called only from their one file, through scopedDb", () => {
  const files = globSync("src/**/*.{ts,tsx}").map((f) => f.replaceAll("\\", "/")).filter((f) => f !== "src/lib/database.types.ts");
  const seam = "src/lib/outreach/mailboxes.ts";
  // Task R6c-4: the health job checks each domain's records again every 6 hours (spec "Deliverability plan"), saving them the same way
  for (const [name, at] of [["sender_domain_checked", ["src/lib/actions/sending.ts", "src/lib/outreach/jobs/health.ts"]], ["sender_mailbox_secret_read", [seam]], ["sender_mailbox_connected", [seam]]] as const) {
    const mentions = files.flatMap((f) => (readFileSync(f, "utf8").match(new RegExp(`\\b\\w+\\.rpc\\("${name}"|${name}`, "g")) ?? []).map((m) => `${f}: ${m}`));
    expect(mentions.sort()).toEqual(at.map((f) => `${f}: db.rpc("${name}"`).sort());
  }
  const action = readFileSync("src/lib/actions/sending.ts", "utf8");
  expect(action.match(/createAdminSupabase\(\)/g)).toHaveLength(1);
  expect(action).toMatch(/scopedDb\(createAdminSupabase\(\), client\)/);
  for (const name of ["addSenderDomain", "checkSenderDomain"]) {
    const start = action.indexOf(`export async function ${name}(`);
    const body = action.slice(start, start + action.slice(start).search(/\r?\n\}\r?\n/));
    expect(body.indexOf("requireClientAdmin(supabase, userId, data.client_id)"), name).toBeGreaterThan(-1);
    expect(body.indexOf("requireClientAdmin(supabase, userId, data.client_id)"), name).toBeLessThan(body.indexOf("checkAndSave("));
  }
  expect(action.match(/checkAndSave\(/g)).toHaveLength(3); // its definition and the two actions above
}, 30_000);

// Audit Task 10: the audit actions' service-role uses: the two signed addresses. The findings go through scopedDb for the audit's client.
const AUDIT_ACTION_DIRECT_CALLS = [
  "src/lib/actions/business-audits.ts: storage (not a literal name)", // beginEvidenceUpload: <client>/<audit>/<uuid>.<ext>, after openAudit
  "src/lib/actions/business-audits.ts: storage (not a literal name)", // evidenceFileUrl: the evidence row's own path, read through RLS first
  "src/lib/actions/business-audits.ts: storage (not a literal name)", // Task AU-1 auditPictures: the screenshot rows' own paths, read through RLS first
];

test("the audit actions call the service role only for the evidence bucket, each after a row-level security read", () => {
  const file = "src/lib/actions/business-audits.ts";
  const text = readFileSync(file, "utf8");
  expect(serviceRoleUses(file, text).sort()).toEqual(AUDIT_ACTION_DIRECT_CALLS);
  // a function's text, from its name to the next line that closes a top-level block
  const body = (name: string) => {
    const start = text.indexOf(`function ${name}(`);
    return text.slice(start, start + text.slice(start).search(/\r?\n\}\r?\n/));
  };
  const before = (name: string, read: string) => {
    const b = body(name);
    expect(b.indexOf(read), `${name} reads first`).toBeGreaterThan(-1);
    expect(b.indexOf(read), `${name} reads before the service role`).toBeLessThan(b.indexOf("createAdminSupabase()"));
  };
  before("beginEvidenceUpload", "await openAudit(supabase");
  before("evidenceFileUrl", 'supabase.from("business_audit_evidence")');
  before("rebuild", 'supabase.from("business_audit_tests")');
  before("freezeAuditReport", "await getAudit(supabase"); // Task 13: the report is built from the RLS read, then frozen through scopedDb
  // Task AU-1: the pictures are signed after the screenshot rows' RLS read; an answer is saved through scopedDb after the finding's
  before("auditPictures", 'supabase.from("business_audit_evidence")');
  before("confirmAuditCheck", 'supabase.from("business_audit_findings")');
  // each person-check action logs its row with the member's session (the definer checks access) before rebuilding with the service role
  for (const [name, rpc] of [["logAuditTest", "business_audit_test_log"], ["followUpAuditTest", "business_audit_test_follow_up"], ["recordAuditObservation", "business_audit_observe"]] as const) {
    const b = body(name);
    expect(b.indexOf(`supabase.rpc("${rpc}"`), name).toBeGreaterThan(-1);
    expect(b.indexOf(`supabase.rpc("${rpc}"`), name).toBeLessThan(b.indexOf("await rebuild("));
  }
});

// Task R6a-6: Call's outcome rebuilds a dialer test call's audit findings through scopedDb only after call_outcome_set ran under the
// member's own session (it checks the member reaches the call, and names that call's client and audit)
test("setCallOutcome reaches the service role only after the member's own call_outcome_set", () => {
  const text = readFileSync("src/lib/actions/calls.ts", "utf8");
  const start = text.indexOf("export async function setCallOutcome(");
  const body = text.slice(start, start + text.slice(start).search(/\r?\n\}\r?\n/));
  expect(body.indexOf('supabase.rpc("call_outcome_set"')).toBeGreaterThan(-1);
  expect(body.indexOf('supabase.rpc("call_outcome_set"')).toBeLessThan(body.indexOf("createAdminSupabase()"));
  expect(body.match(/createAdminSupabase\(\)/g)).toHaveLength(1);
});

test("the ruling 53 scan catches what it must", () => {
  const uses = (code: string) => serviceRoleUses("x.ts", code);
  // allowed: declarations, a property of something else, words in a string, scopedDb and the client row's read, the client made as `admin`
  expect(
    uses(`type D = { admin: Client };
      async function readClient(admin: Client) {}
      const { admin, now = Date.now } = deps;
      const db = scopedDb(admin, 7);
      readClient(admin, db, 7);
      const ok = powers.admin && "an owner or admin";
      const row = { canManage: powers.admin };
      const scoped = scopedDb(deps.admin, 7);
      runEngine({ admin: createAdminSupabase() });
      const admin2 = scopedDb(createAdminSupabase(), 7);
      { const admin = createAdminSupabase(); }`),
  ).toEqual([]);
  expect(uses(`admin.rpc("engine_claim", {}); admin.from("contacts").select("id");`)).toEqual(["x.ts: rpc engine_claim", "x.ts: from contacts"]);
  for (const [code, use] of [
    [`admin.from(table)`, "x.ts: from (not a literal name)"],
    [`deps.admin.rpc("engine_effect")`, "x.ts: rpc engine_effect"],
    [`runStep(deps.admin)`, "x.ts: handed to runStep"],
    [`const { admin: service } = deps;`, "x.ts: BindingElement"],
    ["admin\n  .rpc(`engine_${kind}`)", "x.ts: rpc (not a literal name)"],
    [`admin["from"]("contacts")`, "x.ts: ElementAccessExpression"],
    [`admin.storage.from("vault")`, "x.ts: storage (not a literal name)"],
    [`runStep({ ...ctx, admin })`, "x.ts: ShorthandPropertyAssignment"],
    [`runStep({ db: admin })`, "x.ts: PropertyAssignment"],
    [`await runStep(ctx, admin)`, "x.ts: handed to runStep"],
    [`const service = admin;`, "x.ts: VariableDeclaration"],
    [`createAdminSupabase().from("contacts")`, "x.ts: createAdminSupabase() in PropertyAccessExpression"],
    [`const sr = createAdminSupabase();`, "x.ts: createAdminSupabase() in VariableDeclaration"],
  ]) {
    expect(uses(code!), code).toEqual([use]);
  }
});

// Task R5b-2: the booking page's service-role uses, pinned as the engine's are, and the order of a booking (EN368 #2, R5b-1's concern): the
// try is counted per IP in the database first, then Google's busy times are read again (a request), then appointment_book re-checks the slot.
// Task R5b-3: the change links' definers (view, times, the try counted per IP before the move's Google read and before a cancel, the move
// and the cancel, each re-checking the calendar's policy) and the one-time link's view.
const BOOKING_DIRECT_CALLS = [
  "src/lib/booking/server.ts: handed to readRecipient", // the booking's contact for its confirmation link, checked against its client
  "src/lib/booking/server.ts: handed to sendConfirm", // the confirmation link, after the answer (readRecipient, then sendOneOff through scopedDb)
  "src/lib/booking/server.ts: handed to writeNow", // Task R5c-3: the booking's own Google event at once (google-writes.ts, pinned above)
  "src/lib/booking/server.ts: rpc booking_change_cancel",
  "src/lib/booking/server.ts: rpc booking_change_move",
  "src/lib/booking/server.ts: rpc booking_change_slots",
  "src/lib/booking/server.ts: rpc booking_change_take", // the move's
  "src/lib/booking/server.ts: rpc booking_change_take", // the cancel's
  "src/lib/booking/server.ts: rpc booking_change_view",
  "src/lib/booking/server.ts: rpc booking_confirm_use",
  "src/lib/booking/server.ts: rpc booking_confirm_view",
  "src/lib/booking/server.ts: rpc booking_group_view", // Task R5c-1: a group's page
  "src/lib/booking/server.ts: rpc booking_once_view",
  "src/lib/booking/server.ts: rpc booking_page_book",
  "src/lib/booking/server.ts: rpc booking_page_lead",
  "src/lib/booking/server.ts: rpc booking_page_take",
  "src/lib/booking/server.ts: rpc booking_page_view",
  "src/lib/booking/server.ts: rpc calendar_slots_service",
];

test("the booking page calls the service-role client only for its definers, and counts a try before Google and the booking", () => {
  const file = "src/lib/booking/server.ts";
  const text = readFileSync(file, "utf8");
  expect(serviceRoleUses(file, text).sort()).toEqual(BOOKING_DIRECT_CALLS);
  const book = text.slice(text.indexOf("export async function bookOnPage"));
  const [take, busy, booking] = ["rpc(\"booking_page_take\"", "busyBeforeBooking(", "rpc(\"booking_page_book\""].map((call) => book.indexOf(call)) as [number, number, number];
  expect(take).toBeGreaterThan(-1);
  expect(busy).toBeGreaterThan(take);
  expect(booking).toBeGreaterThan(busy);
  // Task R5b-3: a move in the same order (counted, then Google, then the move); a cancel counted before it is made
  const move = text.slice(text.indexOf("export async function moveOnPage"));
  const [moveTake, moveBusy, moved] = ["rpc(\"booking_change_take\"", "busyBeforeBooking(", "rpc(\"booking_change_move\""].map((call) => move.indexOf(call)) as [number, number, number];
  expect(moveTake).toBeGreaterThan(-1);
  expect(moveBusy).toBeGreaterThan(moveTake);
  expect(moved).toBeGreaterThan(moveBusy);
  const cancel = text.slice(text.indexOf("export async function cancelOnPage"));
  expect(cancel.indexOf("rpc(\"booking_change_take\"")).toBeGreaterThan(-1);
  expect(cancel.indexOf("rpc(\"booking_change_cancel\"")).toBeGreaterThan(cancel.indexOf("rpc(\"booking_change_take\""));
  // the pages, the actions and the components never hold the service role themselves
  for (const other of globSync("src/{app/(public)/b,components/booking}/**/*.tsx").concat(["src/lib/booking/actions.ts", "src/lib/booking/words.ts"])) {
    expect(SERVICE_ROLE.test(readFileSync(other, "utf8")), other).toBe(false);
  }
});

// Task R5d-1: the pay page's and the engine's paid-booking uses: the pay view and the client's own row by the signed link's ids, the two
// cross-client claims, and the booker's contact for the refund message (readRecipient, then sendOneOff through scopedDb).
const BOOKING_PAY_DIRECT_CALLS = [
  "src/lib/booking/pay.ts: from clients",
  "src/lib/booking/pay.ts: handed to payIds", // Task SEC-1: the pay token's booking, by its kept hash or an old-style link's rule
  "src/lib/booking/pay.ts: handed to readRecipient",
  "src/lib/booking/pay.ts: handed to tellRefunded", // a refund made at the provider: the booker told
  "src/lib/booking/pay.ts: handed to tellRefunded", // fix round 1 M5: nothing left to refund (refunded already): done, the booker told
  "src/lib/booking/pay.ts: rpc booking_holds_release",
  "src/lib/booking/pay.ts: rpc booking_pay_find", // SEC-1: a pay link's booking by its hash (cross-client: the hash names it)
  "src/lib/booking/pay.ts: rpc booking_pay_legacy", // SEC-1: an old-style link opens only a booking made before SEC-1
  "src/lib/booking/pay.ts: rpc booking_pay_view",
  "src/lib/booking/pay.ts: rpc booking_refunds_claim",
];

test("the pay page and the paid-booking jobs call the service-role client only for their definers and claims", () => {
  const file = "src/lib/booking/pay.ts";
  expect(serviceRoleUses(file, readFileSync(file, "utf8")).sort()).toEqual(BOOKING_PAY_DIRECT_CALLS);
});

// Task R6a-2: the outreach worker's service-role uses. The route makes the client and hands it to the registry; the registry hands it to each
// due job; the import job calls only the definers of migration outbound_imports (service role only, platform tables, cross-client by design
// as engine_claim). Later jobs add their own lines (EN428 C13).
const OUTREACH_WORKER_DIRECT_CALLS = [
  "src/app/api/outreach-worker/route.ts: createAdminSupabase() in CallExpression", // made per run and handed to runJobs, the registry
  // Task R6f-1 (carry C244): the answers job lists the answers the gate held whose later send is due, across Trifecta's own account
  // (outreach_answers_due), then sends each through scopedDb for its client (sendAnswerLater)
  "src/lib/outreach/jobs/answers.ts: rpc outreach_answers_due",
  // Task R6a-6: the callback job reads the leads' test calls still watched, and the audits whose findings it has still to rebuild, across
  // clients (EN442); each answer, rebuild and mark goes through scopedDb for its client; the dnc job's check of the platform's do-not-call
  // lists (it alerts Trifecta's owners only)
  "src/lib/outreach/jobs/callback.ts: rpc outreach_callback_rebuilds",
  "src/lib/outreach/jobs/callback.ts: rpc outreach_callback_watch",
  "src/lib/outreach/jobs/dnc.ts: rpc dnc_check",
  // Task R6a-5: the expire job deletes the leads never contacted after 90 days, across clients (blocks never); the find job lists the running
  // prospecting runs of Trifecta's own account, then works each through scopedDb for its client (findDay)
  "src/lib/outreach/jobs/expire.ts: rpc outbound_expire",
  "src/lib/outreach/jobs/find.ts: rpc outbound_find_runs",
  // Task R6c-4: the health job (every 6 hours) and the gates job (daily), across Trifecta's own account: steps held too long end
  // (outbound_held_end), each domain's records and link address are checked again and each mailbox's signals read (outreach_health_read),
  // and each write goes through scopedDb for its client (sender_domain_checked, sender_domain_links_checked, sender_health_apply,
  // outreach_gate_apply); the gates read every domain's gates (outreach_gates_read). Never a deleted client or another account.
  // Fix round 1 (Ruling EN463 D3): the standing rule stops an address source that bounces (outreach_source_stops_apply; an owner or admin
  // lifts it, EN465 N1); the Google-warning fallback goes through scopedDb (outreach_warning_fallback, D8)
  "src/lib/outreach/jobs/gates.ts: handed to judgeGates",
  "src/lib/outreach/jobs/gates.ts: rpc outreach_gates_read",
  // Task R6e-1: the weekly grading job reads each step's sends and replies across Trifecta's own running and paused runs
  // (outreach_grading_read), then writes each proposal through scopedDb for its client (outreach_suggestion_add)
  "src/lib/outreach/jobs/grading.ts: handed to grade",
  "src/lib/outreach/jobs/grading.ts: rpc outreach_grading_read",
  "src/lib/outreach/jobs/grading.ts: rpc outreach_grading_week_release", // fix round 2 (EN489 M10): a read that failed lets go of its week
  "src/lib/outreach/jobs/grading.ts: rpc outreach_grading_week_take", // fix round (EN488 M10): the week is read once, marked first
  "src/lib/outreach/jobs/health.ts: handed to checkDomain",
  "src/lib/outreach/jobs/health.ts: handed to checkHealth",
  "src/lib/outreach/jobs/health.ts: handed to read",
  "src/lib/outreach/jobs/health.ts: handed to read",
  "src/lib/outreach/jobs/health.ts: rpc outbound_held_end",
  "src/lib/outreach/jobs/health.ts: rpc outreach_health_read",
  "src/lib/outreach/jobs/health.ts: rpc outreach_source_stops_apply",
  "src/lib/outreach/jobs/import.ts: handed to importDue", // the due check
  "src/lib/outreach/jobs/import.ts: handed to importDue", // and the run's own read of what to do
  "src/lib/outreach/jobs/import.ts: handed to importOverture", // one wanted area box: its chunks planned, then run
  "src/lib/outreach/jobs/import.ts: handed to importRun", // the run, once it holds the import lease
  "src/lib/outreach/jobs/import.ts: handed to overtureWanted", // the areas and trades of Trifecta's own runs
  "src/lib/outreach/jobs/import.ts: handed to plan", // the week's licence chunks
  "src/lib/outreach/jobs/import.ts: handed to plan", // an area's Overture chunks (importOverture)
  "src/lib/outreach/jobs/import.ts: handed to runChunk", // one claimed chunk
  "src/lib/outreach/jobs/import.ts: handed to runChunks", // importOverture's Overture chunks
  "src/lib/outreach/jobs/import.ts: handed to runChunks", // the job's chunks of every source
  "src/lib/outreach/jobs/import.ts: handed to save", // a batch of a file's rows (write)
  "src/lib/outreach/jobs/import.ts: handed to save", // a TDLR page
  "src/lib/outreach/jobs/import.ts: handed to stop", // a failed chunk, with its code
  "src/lib/outreach/jobs/import.ts: handed to stop", // a paused chunk (the run's time is up)
  "src/lib/outreach/jobs/import.ts: handed to tdlr", // a TDLR chunk's pages
  "src/lib/outreach/jobs/import.ts: handed to withImportLease", // the job takes the import lease (fix round 1, M4)
  "src/lib/outreach/jobs/import.ts: handed to write", // an Overture chunk's places
  "src/lib/outreach/jobs/import.ts: handed to write", // a licence file's rows
  "src/lib/outreach/jobs/import.ts: rpc import_chunk_claim", // one chunk, leased; one running chunk per source
  "src/lib/outreach/jobs/import.ts: rpc import_chunk_stop", // lets go of the chunk this run holds (its lease)
  "src/lib/outreach/jobs/import.ts: rpc import_chunks_plan", // queues chunks once each
  "src/lib/outreach/jobs/import.ts: rpc import_due", // what is due: chunks, the weekly files, the monthly areas
  "src/lib/outreach/jobs/import.ts: rpc import_overture_wanted", // Trifecta's own runs only; never a deleted client or a demo agency
  "src/lib/outreach/jobs/import.ts: rpc import_run_release", // lets go of the lease it holds (its token)
  "src/lib/outreach/jobs/import.ts: rpc import_run_take", // one import anywhere at a time (M4)
  "src/lib/outreach/jobs/import.ts: rpc licence_records_import", // a batch, under the chunk's lease
  "src/lib/outreach/jobs/import.ts: rpc place_records_import", // a batch, under the chunk's lease
  "src/lib/outreach/jobs/index.ts: handed to job.due", // each registered job's due check
  "src/lib/outreach/jobs/index.ts: handed to job.run", // and its run
  // Task R6f-2 (carry C251): the later job lists Trifecta's own not-now replies whose day came (outreach_later_due), then starts each one's
  // light audit or drafts its answer through scopedDb for its client (answerLater)
  "src/lib/outreach/jobs/later.ts: rpc outreach_later_due",
  // Task R6d-1: the poll job lists the mailboxes due to be read across Trifecta's own account (outreach_poll_due), then reads each through
  // scopedDb for its client (pollMailbox)
  "src/lib/outreach/jobs/poll.ts: rpc outreach_poll_due",
  // Task R6c-3: the release job puts approved leads of Trifecta's own running runs into their sequences, across runs, up to each day's room
  // (outbound_release: never a deleted client, never while Stop all is on or email is off)
  "src/lib/outreach/jobs/release.ts: handed to releaseLeads",
  "src/lib/outreach/release.ts: rpc outbound_release",
  "src/lib/outreach/release.ts: rpc platform_app_origin_set", // fix round 1 (EN457 M1): APP_URL's https origin, the one host a link may use

];

test("the outreach worker calls the service role only for the import's definers, and the rest of the lead engine never holds it", () => {
  const outreach = globSync("src/lib/outreach/**/*.ts").map((f) => f.replaceAll("\\", "/"));
  const files = ["src/app/api/outreach-worker/route.ts", ...outreach];
  expect(files.flatMap((f) => serviceRoleUses(f, readFileSync(f, "utf8"))).sort()).toEqual(OUTREACH_WORKER_DIRECT_CALLS);
  for (const file of outreach) expect(SERVICE_ROLE.test(readFileSync(file, "utf8")), file).toBe(false);
});

// Task R6c-4: the deliverability actions reach the service role only to run the health check for their own account's mailboxes, each after its
// definer ran with the member's own session (which checks the membership, aal2, Trifecta's own account and the role). Fix round 1 (EN463
// D10): one helper (checkNow) holds it, best effort; each action calls it only after its definer answered
test("the deliverability actions hand the service role only to checkHealth, each after its definer", () => {
  const file = "src/lib/actions/deliverability.ts";
  const text = readFileSync(file, "utf8");
  expect(serviceRoleUses(file, text)).toEqual([`${file}: createAdminSupabase() in CallExpression`]);
  const helper = text.slice(text.indexOf("async function checkNow("), text.indexOf("async function checkNow(") + 400);
  expect(helper).toContain("await checkHealth(createAdminSupabase(), new Date(), scope);");
  for (const [name, rpc] of [["recordSeedTest", "seed_test_record"], ["saveSpamRate", "postmaster_entry_save"], ["resumeMailbox", "sender_mailbox_resume"]]) {
    const start = text.indexOf(`export async function ${name}(`);
    const body = text.slice(start, start + text.slice(start).search(/\r?\n\}\r?\n/));
    expect(body.indexOf(`supabase.rpc("${rpc}"`), name).toBeGreaterThan(-1);
    expect(body.indexOf(`supabase.rpc("${rpc}"`), name).toBeLessThan(body.indexOf("checkNow({ clientId: data.client_id"));
  }
});

// Task R6d-2 fix round (EN479 M2): the Replies actions and the answer's editor reach the service role only after the member's own session
// acted (the definer that checks them, or the reply read through row-level security), and the yes flow's two service-role functions are
// named in one place, answers.ts, through the scopedDb its caller hands in
test("the Replies actions and the answer's editor reach the service role only after the member's own session", () => {
  const text = readFileSync("src/lib/actions/replies.ts", "utf8");
  const body = (name: string) => {
    const start = text.indexOf(`function ${name}(`);
    return text.slice(start, start + text.slice(start).search(/\r?\n\}\r?\n/));
  };
  const before = (name: string, first: string, then: string) => {
    const b = body(name);
    expect(b.indexOf(first), `${name}: ${first}`).toBeGreaterThan(-1);
    expect(b.indexOf(first), `${name}: ${first} before ${then}`).toBeLessThan(b.indexOf(then));
  };
  before("relabelReply", 'supabase.rpc("outreach_reply_relabel"', "await labelled(");
  before("liftStop", 'supabase.rpc("outreach_stop_lift"', "await labelled(");
  before("draftReplyAnswer", "await replyOf(supabase", "createAdminSupabase()");
  expect(body("replyOf")).toContain('supabase.from("messages")');
  expect(body("labelled")).toContain("createAdminSupabase()");
  expect(text.match(/\blabelled\(/g)).toHaveLength(3); // its own definition and the two calls after the member's rpc
  expect(text.match(/createAdminSupabase\(\)/g)).toHaveLength(3); // labelled, draftReplyAnswer, sendAnswer
  // Send: the member's own outreach_answer_send (who may send, both checks, current facts, once) before anything through the service role
  expect(body("sendAnswer")).toMatch(/sendTheAnswer\(supabase, scopedDb\(createAdminSupabase\(\), data\.client_id\)/);
  const answers = readFileSync("src/lib/outreach/answers.ts", "utf8");
  const send = answers.slice(answers.indexOf("export async function sendAnswer("));
  expect(send.indexOf('people.rpc("outreach_answer_send"')).toBeGreaterThan(-1);
  expect(send.indexOf('people.rpc("outreach_answer_send"')).toBeLessThan(send.search(/\bdb[.,)]/));
  // the editor: loadDraftEditor reads the check through row-level security, then the member's outreach_draft_revise, before the scopedDb
  const page = readFileSync("src/app/(app)/clients/[clientId]/prospecting/replies/answer/[checkId]/page.tsx", "utf8");
  expect(page.match(/createAdminSupabase\(\)/g)).toHaveLength(1);
  expect(page).toMatch(/loadDraftEditor\(supabase, scopedDb\(createAdminSupabase\(\), clientId\), clientId, checkId, "answer"\)/);
  const review = readFileSync("src/lib/outreach/review.ts", "utf8");
  const load = review.slice(review.indexOf("export async function loadDraftEditor("));
  expect(load.indexOf('supabase.from("outreach_checks")')).toBeLessThan(load.indexOf("draftForPerson(supabase, db"));
  const draft = readFileSync("src/lib/automation/outreach-draft.ts", "utf8");
  const person = draft.slice(draft.indexOf("export async function draftForPerson("));
  expect(person.indexOf('people.rpc("outreach_draft_revise"')).toBeLessThan(person.indexOf("answerDraftContext(db"));
});

// Task R6f-1 (carry C244): and the held answer's later send, outreach_answer_send_later, the same way
test("outreach_yes_start, outreach_reply_wait and outreach_answer_send_later are called only from answers.ts, through scopedDb", () => {
  const files = globSync("src/**/*.{ts,tsx}").map((f) => f.replaceAll("\\", "/")).filter((f) => f !== "src/lib/database.types.ts");
  // fix round (EN491 M3): and what a Send leaves for later, written only by outreach_answer_later_set: answers.ts never updates outreach_checks
  expect(readFileSync("src/lib/outreach/answers.ts", "utf8")).not.toMatch(/\.update\(\s*["']outreach_checks["']/);
  for (const name of ["outreach_yes_start", "outreach_reply_wait", "outreach_answer_send_later", "outreach_answer_later_set"]) {
    // every call, whatever client makes it (the names also appear in comments)
    const calls = files.flatMap((f) => (readFileSync(f, "utf8").match(new RegExp(`\\b\\w+\\s*\\.\\s*rpc\\(\\s*["'\`]${name}["'\`]`, "g")) ?? []).map((m) => `${f}: ${m}`));
    expect(calls).toEqual([`src/lib/outreach/answers.ts: db.rpc("${name}"`]);
  }
}, 30_000);

// Task DS-3 (EN812, DS-2 review M7): the demo line is allowed the service role only behind the member's own read of the prospect. In every
// src/lib/actions/demo-*.ts file, each exported action that reaches the service role reads the prospect with the member's session
// (loadProspect(supabase, ...)) before its first createAdminSupabase(), and uses it only through scopedDb, for the prospect's own client;
// the src/lib/demo/** modules never reach the service role themselves (the action hands them that client's scopedDb).
test("the demo line (DS-3): the member reads the prospect before the service role, only through scopedDb, and src/lib/demo never makes the client", () => {
  const actions = globSync("src/lib/actions/demo-*.ts").map((f) => f.replaceAll("\\", "/"));
  expect(actions).toContain("src/lib/actions/demo-chat.ts");
  for (const file of actions) {
    const text = readFileSync(file, "utf8");
    if (!SERVICE_ROLE.test(text)) continue;
    // each function body: from one top-level function to the next
    const parts = text.split(/\r?\n(?=(?:export )?(?:async )?function )/);
    const reaching = parts.filter((part) => part.includes("createAdminSupabase()"));
    expect(reaching.length, file).toBeGreaterThan(0);
    for (const part of reaching) {
      const name = /function (\w+)/.exec(part)?.[1] ?? "?";
      expect(part.indexOf("loadProspect(supabase,"), `${file} ${name}`).toBeGreaterThan(-1);
      expect(part.indexOf("loadProspect(supabase,"), `${file} ${name}`).toBeLessThan(part.indexOf("createAdminSupabase()"));
      expect(part.match(/createAdminSupabase\(\)/g)?.length, `${file} ${name}`).toBe((part.match(/scopedDb\(createAdminSupabase\(\), prospect\.client_id\)/g) ?? []).length);
    }
  }
  // the pre-fill is the one exception, pinned by the DS-4 test above (one scopedDb reach, after the owner check and the member read)
  const demoFiles = globSync("src/lib/demo/**/*.{ts,tsx}").filter((f) => f.replaceAll("\\", "/") !== "src/lib/demo/prefill.ts");
  expect(demoFiles.length).toBeGreaterThan(3);
  for (const file of demoFiles) expect(/createAdminSupabase\(|SUPABASE_SERVICE_ROLE_KEY|supabase\/admin["']/.test(readFileSync(file, "utf8")), file).toBe(false);
});
