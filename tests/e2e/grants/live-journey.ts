import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { type Browser, expect, type Page } from "@playwright/test";
import yauzl, { type Entry } from "yauzl";
import { type AnthropicMock, startAnthropicMock } from "../../integration/mocks/anthropic";
import { ANTHROPIC_MOCK_PORT, APP_URL } from "../app-url";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, PAGE_LOAD_MS } from "../helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp, superuser } from "../users";

// The live journey's rows and steps (grant writer Phase 4 Task 27; shared by writer-live-journey.spec.ts and, Phase 5 bridges B4 to B6,
// full-journey.spec.ts). seedRows writes, as the database owner, the live rows of Phase 3's handoff fixture set as tests/integration/grants/
// writer-contract.test.ts writes them (Task 26): a live grant with its approved rules and requirement review, the agency's approved research
// with its statements, three award records and an approved `allowed` AI rule; the workspace of the spec's funding client with S assigned and
// the customer's confirmed facts (its legal name among them, which a client package needs). seedApplication adds the application, checked by
// the grant worker's own re-check (Eligible, then assessed), then at strategy approval with an approved Proceed brief that cites them. No
// document, licence or pattern row: those are the packet's coverage, not the journey's. The Claude stand-in writes the draft from the sources
// the write call sends (a framing sentence, a fact sentence citing the edited fact, the criterion's own words citing it), no claim of a strategy
// brief, and answers each review call "meets" with no finding (never the real API). The steps are a person's: every one is a press in the app.
export const SHOTS = ".superpowers/sdd/2026-11-16-grant-operations-phase-5/screens"; // git-ignored, never staged
export const LEGAL = "Harbor Mill Co LLC";
export const QUOTE = "Applicants may use software tools to prepare any part of this application."; // the allowed rule's quote
export const S = {
  criterion: "Applications are scored on the project narrative and the budget.",
  mission: "The program supports small businesses in rural areas.",
  priority: "Projects that create jobs in rural counties are a priority.",
  purpose: "The program funds equipment that helps a rural business grow.",
  restriction: "Funds may not pay for land or buildings.",
  outcome: "Grantees report the jobs created after one year.",
  guidance: "Reviewers read the narrative for a clear plan and a budget that fits it.",
  registration: "Applicants must be registered in SAM.gov before they apply.",
  pages: "The project narrative may not exceed ten pages.",
  instruction: "Describe the project and its jobs in the Project Narrative.",
  budget: "Applicants must match one quarter of the amount asked for.",
  removed: "Applicants should describe the history of their firm.",
  ai: QUOTE,
};
export const ANALYSIS = "The narrative should lead with the jobs the equipment creates, since jobs are a stated priority.";
export const SECTION = S.criterion; // the plan's one section: the criterion, as no instruction names a part
export const EDITED = "Type of organization: LLC"; // the entity type fact's claim once a person saved it in Evidence (claimFor)
export const FRAMING = "This section describes the proposed work and why it matters.";
export const FACT_SENTENCE = "The applicant is an LLC by its type of organization.";
export const CHANGED = "The research changed. Take the new research to go on.";
export const CHANGED_AT_REVIEW = "The research changed. Send the writing back to drafting first, then take the new research there."; // fix round 2, M-j
export const GR100 = "The research for this application is not ready for writing. Open the Strategy page to see what is missing.";
export const ASK = "This will use part of this month's AI allowance. Continue?";
export const TEST_MARK = "TEST DATA. NOT FOR SUBMISSION.";
export const MARKER = /\[\d+(?:, \d+)*\]/; // a draft's source marker, " [1]" or " [1, 2]"
export const LINE = "Milling equipment for the new line (synthetic)";
export const CHECKING = { title: "Eligibility is being checked again", why: "Something the decision rests on changed, so eligibility is being checked again by itself." }; // the guide's
export const HELD = "The research changed. The strategy brief is out of date. Build it again and have it approved first, then take the new research."; // WRITER_WORDS.held
export const RELEASE_NOTE = "Read every section and the budget against the plan (synthetic).";

// what a release says of its package once it is the version the client approves (bridge B4)
export const RELEASED = (versionNo: number) => ({
  said: `The released package is version ${versionNo}, approved inside the agency.`, kept: `The package is version ${versionNo} of the application, approved inside the agency.`,
});

export const lit = (s: string) => `'${s.replaceAll("'", "''")}'`;
export const one = <T>(q: string) => localQuery<T>(q)[0]!;
export const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
export async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}
export const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
// the page at 1280 and at 390 wide: axe at both, nothing scrolls sideways, a screenshot of each when it has a name
export async function bothWidths(page: Page, name?: string) {
  const style = "nextjs-portal { display: none !important; }";
  if (name) mkdirSync(SHOTS, { recursive: true });
  for (const [width, height, suffix] of [[390, 844, "-phone"], [1280, 720, ""]] as const) {
    await page.setViewportSize({ width, height });
    await axe(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${name ?? page.url()} at ${width} px scrolls sideways`).toBe(true);
    if (name) await page.screenshot({ path: `${SHOTS}/${name}${suffix}.png`, fullPage: true, animations: "disabled", style });
  }
}
// superuser, with the database's own words when it refuses (the CLI writes them to stdout)
export function sql(statement: string) {
  try {
    superuser(statement);
  } catch (error) {
    throw new Error(`${(error as { stdout?: string }).stdout ?? ""}`.trim() || String(error));
  }
}
export const seed = (body: string) => sql(`do $$ begin perform set_config('app.grants_seed', 'on', true); ${body}; end $$`);
export const sentence = (page: Page, n: number) => page.getByRole("group", { name: `Sentence ${n}`, exact: true });

// The Claude stand-in. The write call gets the draft from the sources it sends: the data is the input's JSON (final merge: no packet tags),
// its "<" escaped.
const dataOf = (content: string) => JSON.parse(/^<input>\n([\s\S]*)\n<\/input>$/.exec(content)?.[1] ?? "{}") as {
  section?: { criteria?: { key: string; text: string }[] }; sources?: { key: string; text: string }[];
};
function answer(body: Record<string, unknown>) {
  const content = String((body.messages as { content?: unknown }[] | undefined)?.[0]?.content ?? "");
  // the brief's four calls write no claim (code's own stand), the last proposes Proceed
  const sections = content.match(/^Sections to write: (.*)$/m)?.[1];
  let text: unknown = sections ? { claims: [], recommendation: sections.endsWith("recommendation") ? "proceed" : null, recommendation_refs: [] } : { level: "meets", reason: "The section names the applicant and answers the criterion in its own words.", findings: [] };
  if (content.includes('"task":"Write the first draft of this section."')) {
    const data = dataOf(content);
    const fact = data.sources?.find((s) => s.text.startsWith(EDITED) || s.text.startsWith("An LLC"))?.key ?? "fact:0"; // none: the sentence is dropped, and the spec says so
    const criterion = data.section?.criteria?.[0] ?? { key: "item:0", text: S.criterion };
    text = { paragraphs: [{ sentences: [
      { text: FRAMING, kind: "framing", cites: [], gap: null },
      { text: FACT_SENTENCE, kind: "fact", cites: [fact], gap: null },
      { text: criterion.text, kind: "fact", cites: [criterion.key], gap: null },
    ] }] };
  }
  return {
    status: 200,
    body: { id: "msg_live", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(text) }], stop_reason: "end_turn",
            stop_sequence: null, usage: { input_tokens: 4_000, output_tokens: 600 } },
  };
}

// The entries of a zip (a client package or a DOCX), read with yauzl as tests/unit/grants/writer/export.test.ts reads them.
export const unzip = (bytes: Uint8Array) =>
  new Promise<Map<string, Buffer>>((resolve, reject) => {
    yauzl.fromBuffer(Buffer.from(bytes), { lazyEntries: true, validateEntrySizes: true, strictFileNames: true }, (error, file) => {
      if (error || !file) return reject(error);
      const read = new Map<string, Buffer>();
      file.on("entry", (entry: Entry) =>
        file.openReadStream(entry, (streamError, stream) => {
          if (streamError || !stream) return reject(streamError);
          const chunks: Buffer[] = [];
          stream.on("data", (chunk: Buffer) => chunks.push(chunk));
          stream.on("error", reject);
          stream.on("end", () => {
            read.set(entry.fileName, Buffer.concat(chunks));
            file.readEntry();
          });
        }),
      );
      file.once("end", () => resolve(read));
      file.once("error", reject);
      file.readEntry();
    });
  });
// The text of a PDF, through pdfjs-dist (the app's own reader, loaded here in the test's Node only).
export async function pdfText(bytes: Uint8Array): Promise<string> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, verbosity: 0 }); // a plain copy: pdfjs refuses a Buffer
  const doc = await task.promise;
  const texts: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) texts.push((await (await doc.getPage(n)).getTextContent()).items.map((i) => ("str" in i ? i.str : "")).join(" "));
  await task.destroy();
  return texts.join(" ").replace(/\s+/g, " ");
}
// The text of a DOCX: its document part's runs, the tags taken out.
export const docxText = async (bytes: Uint8Array) => (await unzip(bytes)).get("word/document.xml")!.toString("utf8").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");


// One spec's journey: its own client, customer, grant and people, so two specs never meet. Every page a step opens passes `check`.
export function liveJourney(o: { src: string; grant: string; client: string; company: string; ownerEmail: string; staffEmail: string; check?: (page: Page, name?: string) => Promise<void> }) {
  const { src: SRC, grant: GRANT, client: CLIENT, company: COMPANY } = o;
  const NOFO_URL = `https://www.grants.gov/${SRC}/nofo`;
  const check = o.check ?? ((page: Page) => axe(page));
  const j = { owner: {} as Credentials, staff: {} as Credentials, claude: undefined as AnthropicMock | undefined, clientId: 0, workspaceId: 0, appId: 0 };
  const application = () => `/clients/${j.clientId}/grants/applications/${j.appId}`;
  const writing = () => `${application()}/writing`;
  const strategy = () => `${application()}/strategy`;
  const current = (page: Page) => page.getByRole("region", { name: "Writing guide" }).locator("li[aria-current='step']");
  const steps = (page: Page) => region(page, "What to do next").locator("ol[aria-label='Steps'] > li");
  // the application page's one guide ("What to do next"): its current step, named, with every step before it done and none of it doubled
  // (action null: there is nothing to press, as while a check runs)
  async function applicationGuide(page: Page, title: string, action: string | null, name?: string) {
    await open(page, application());
    const now = region(page, "What to do next").locator("li[aria-current='step']");
    await expect(now).toHaveCount(1);
    await expect(now).toContainText(title);
    await expect(now.getByRole("link")).toHaveText(action === null ? [] : [action]);
    const titles = (await steps(page).allInnerTexts()).map((t) => t.split("\n")[0]!.replace(/^\d+\. /, "").trim());
    const order = [["Review the grant's official rules"], ["Check eligibility", CHECKING.title, "Settle what the eligibility check lists"], ["Review the funder research"],
      ["Build the strategy brief"], ["Decide"], ["Write the application"], ["Our own review"], ["Release to the client"]];
    const at = order.map((words) => titles.findIndex((x) => words.some((t) => x.startsWith(t))));
    expect(at.every((n, i) => n >= 0 && (i === 0 || n > at[i - 1]!)), titles.join(" | ")).toBe(true);
    // before the writing opens Phase 3's last step says it is not ready; from there on Phase 4's steps say the rest
    const early = ["eligibility_review", "strategy_in_progress"].includes(one<{ stage: string }>(`select stage from grant_applications where id = ${j.appId}`).stage);
    expect(titles.filter((t) => t.includes("eady for writing")), titles.join(" | ")).toEqual(early ? ["Not ready for writing"] : []);
    const states = await steps(page).evaluateAll((lis) => lis.map((li) => (li.hasAttribute("aria-current") ? "now" : li.textContent!.includes("Done") ? "done" : "later")));
    expect(states.slice(0, states.indexOf("now")).every((s) => s === "done"), titles.join(" | ")).toBe(true);
    // what is done comes before what is next; only text already written stays done while Phase 3 asks for something first (B6)
    const nowAt = states.indexOf("now");
    const doneLater = titles.filter((t, i) => i > nowAt && states[i] === "done");
    expect(doneLater.every((t) => nowAt < titles.indexOf("Write the application") && ["Write the application", "Our own review"].includes(t)), titles.join(" | ")).toBe(true);
    await check(page, name);
  }

  // The grant worker, run until none of this client's jobs waits (a job queued for later is made due at once), as grants-guided-journey.spec.ts runs it.
  async function work() {
    await expect.poll(async () => {
      const worked = await fetch(`${APP_URL}/api/grants/worker`, { method: "POST", headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` } });
      expect(worked.status).toBe(200);
      superuser(`update public.grant_jobs set run_after = now() where client_id = ${j.clientId} and status = 'queued' and run_after > now()`);
      return one<{ n: number }>(`select count(*)::int as n from grant_jobs where client_id = ${j.clientId} and status in ('queued', 'running')`).n;
    }, { timeout: 150_000, intervals: [500, 1_000, 2_000] }).toBe(0);
  }

  // The client (its applications, writing, exports and files go with it), after its documents are disposed of as the approved disposal does
  // (linked documents are kept, GR003); then the grant (its research, rules, knowledge and AI rule go with it) and its award records.
  async function removeAll() {
    superuser(`delete from public.grant_jobs where client_id in (select id from public.clients where name = ${lit(CLIENT)})`);
    superuser(`do $$ begin perform set_config('app.grant_disposing', 'on', true);
      update public.vault_documents d set status = 'disposed', disposed_at = now() from public.clients c
      where c.id = d.client_id and c.name = ${lit(CLIENT)} and d.status <> 'disposed'; end $$`);
    await deleteClientsNamed(CLIENT);
    seed(`delete from public.grant_opportunities where source_id = ${lit(SRC)}; delete from public.grant_awards where source_id like ${lit(`${SRC}-aw-%`)}`);
  }

  // the grant's record as the sync of its source writes it, and as its source closed it
  const record = (status: "posted" | "closed") => ({
    source_key: "grants_gov", source_id: SRC, data_origin: "live", retrieved_from: "https://api.grants.gov", record_type: "opportunity", title: GRANT,
    official_url: `https://www.grants.gov/search-results-detail/${SRC}`, instruments: ["grant"], source_status: status, close_date: inDays(90),
    close_time_basis: "unknown", close_date_text: "Applications are due on the closing date.", applicant_codes: ["22", "23"],
    eligibility_text: "For-profit businesses may apply.", detail: true,
  });
  const closeGrant = () => seed(`perform public.grant_opportunity_upsert(${lit(JSON.stringify(record("closed")))}::jsonb)`);

  async function seedRows() {
    await removeAll(); // left by an interrupted run
    j.claude = await startAnthropicMock({ port: ANTHROPIC_MOCK_PORT });
    j.claude.reply = answer;
    j.owner = await signedUp(o.ownerEmail, { role: "owner" });
    j.clientId = await createPackClient(j.owner, CLIENT, "funding");
    j.staff = await signedUp(o.staffEmail, { role: "staff", clientIds: [j.clientId] });

    // the workspace and its confirmed facts; the live grant with its approved rules and review, research, award records and AI rule
    const text = Object.values(S).join(" ");
    sql(`do $$
declare
  v_staff uuid := (select id from auth.users where email = ${lit(o.staffEmail)});
  v_owner uuid := (select id from auth.users where email = ${lit(o.ownerEmail)});
  v_agency bigint := (select agency_id from public.clients where id = ${j.clientId});
  v_company bigint; v_contact bigint; v_ws bigint; v_grant bigint; v_hash text; v_url text; v_item bigint; v_version bigint; v_section bigint; v_profile bigint;
  v_text text := ${lit(text)};
  v_ph text := encode(sha256(convert_to(${lit(SRC)}, 'UTF8')), 'hex');
begin
  perform set_config('app.grants_seed', 'on', true);
  insert into public.companies (client_id, name) values (${j.clientId}, ${lit(COMPANY)}) returning id into v_company;
  insert into public.contacts (client_id, company_id, first_name, last_name) values (${j.clientId}, v_company, 'Ines', 'Synthetic') returning id into v_contact;
  insert into public.grant_workspaces (client_id, company_id, primary_contact_id, created_by) values (${j.clientId}, v_company, v_contact, v_owner) returning id into v_ws;
  insert into public.grant_workspace_staff (client_id, workspace_id, user_id) values (${j.clientId}, v_ws, v_staff);
  insert into public.grant_facts (client_id, workspace_id, field_key, claim, value, source, state, confirmed_by, confirmed_at, confirm_note, checked_on, valid_until, created_by)
  select ${j.clientId}, v_ws, f.k, f.claim, f.v::jsonb, 'staff_entry', 'confirmed', v_staff, now(), 'Seen on the filing', current_date,
         private.grant_fact_valid_until(f.k, f.v::jsonb), v_staff
  from (values ('legal_name', ${lit(`The legal name is ${LEGAL}.`)}, ${lit(JSON.stringify(LEGAL))}), ('entity_type', 'An LLC', '"llc"'),
               ('state', 'Located in Texas', '"TX"'), ('desired_amount', 'The customer asks for $40,000.', '4000000'),
               ('registrations', 'Active in SAM.gov', '{"sam_gov": {"yes": true, "expires_on": null}}')) f (k, claim, v);

  perform public.grant_opportunity_upsert(${lit(JSON.stringify(record("posted")))}::jsonb);
  select id, content_hash, official_url into v_grant, v_hash, v_url from public.grant_opportunities where source_id = ${lit(SRC)};
  insert into public.grant_requirements (opportunity_id, owner_agency_id, kind, rule, requirement_text, citation_url, citation_section, origin, review_state, approved_hash, severity)
  values (v_grant, v_agency, 'registration', '{"name": "sam_gov"}', 'Active in SAM.gov', v_url, 'Section C', 'staff', 'approved', v_hash, 'hard');
  update public.grant_requirements set review_state = 'approved', severity = 'hard' where opportunity_id = v_grant and kind = 'applicant_type';
  insert into public.grant_requirement_reviews (owner_agency_id, opportunity_id, content_hash, sources_read, no_requirement, eligibility_text_resolved, outcome,
                                                reviewed_by, reviewed_at, approved_by, approved_at)
  values (v_agency, v_grant, v_hash, jsonb_build_array(jsonb_build_object('url', v_url, 'retrieved_on', current_date)), '[{"quote": "For-profit businesses may apply."}]',
          true, 'complete', v_owner, now(), v_owner, now());

  insert into public.grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
  values ('program', v_grant, 'nofo', 'Rural Equipment NOFO', ${lit(NOFO_URL)}, 'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'https://www.grants.gov')
  returning id into v_item;
  insert into public.grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  values (v_item, encode(sha256(convert_to(v_text, 'UTF8')), 'hex'), 'read', true, '{0}', 'https://www.grants.gov', 'live') returning id into v_version;
  insert into public.grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text, page_from)
  values (v_version, v_item, 1, 'Section E. Application Review Information', 0, char_length(v_text), encode(sha256(convert_to(v_text, 'UTF8')), 'hex'), v_text, 1)
  returning id into v_section;
  update public.grant_knowledge_items set current_version_id = v_version where id = v_item;
  insert into public.grant_funder_profiles (opportunity_id, version, status, inputs_hash, source_version_ids, data_origin)
  values (v_grant, 1, 'ready', v_ph, array[v_version], 'live') returning id into v_profile;
  insert into public.grant_profile_items (profile_id, position, origin, part, claim_type, text, section_id, quote, char_start, char_end, page, value)
  select v_profile, x.pos, 'extract', x.part, 'official_requirement', x.t, v_section, x.t, strpos(v_text, x.t) - 1, strpos(v_text, x.t) - 1 + char_length(x.t), 1, x.v
  from (values (0, 'criterion', ${lit(S.criterion)}, '{"points": 30, "weight_pct": null, "parent_item_id": null, "scored": true}'::jsonb),
               (1, 'mission', ${lit(S.mission)}, null), (2, 'priority', ${lit(S.priority)}, null), (3, 'program_purpose', ${lit(S.purpose)}, null),
               (4, 'restriction', ${lit(S.restriction)}, null), (5, 'outcome_information', ${lit(S.outcome)}, null),
               (6, 'reviewer_guidance', ${lit(S.guidance)}, '{"criterion_item_id": null}'),
               (7, 'submission_rule', ${lit(S.registration)}, '{"kind": "registration", "number": null, "unit": null, "name": "SAM.gov", "doc_kind": null}'),
               (8, 'submission_rule', ${lit(S.pages)}, '{"kind": "page_limit", "number": 10, "unit": "pages", "name": "Project Narrative", "doc_kind": null}'),
               (9, 'application_instruction', ${lit(S.instruction)}, null),
               (10, 'budget_rule', ${lit(S.budget)}, '{"kind": "cost_share", "amount_cents": null, "pct": 25}'),
               (11, 'application_instruction', ${lit(S.removed)}, null),
               (12, 'ai_use_rule', ${lit(S.ai)}, null)) x (pos, part, t, v);
  insert into public.grant_profile_items (profile_id, position, origin, part, claim_type, text, builds_on, confidence)
  select v_profile, 13, 'infer', 'priority', 'reasonable_analysis', ${lit(ANALYSIS)}, array[i.id], 'medium' from public.grant_profile_items i
  where i.profile_id = v_profile and i.position = 2;
  insert into public.grant_profile_reviews (owner_agency_id, profile_id, inputs_hash, removed_item_ids, licence_checked, reviewed_at, approved_at)
  values (v_agency, v_profile, v_ph, array(select id from public.grant_profile_items where profile_id = v_profile and position = 11), true, now(), now());
  update public.grant_requirements set profile_item_id = (select id from public.grant_profile_items where profile_id = v_profile and position = 7)
  where opportunity_id = v_grant and kind = 'registration';
  insert into public.grant_awards (source_id, official_url, content_hash, retrieved_from, data_origin, recipient_name, recipient_classes, amount_obligated_cents,
                                   fiscal_year, assistance_listings, recipient_state, award_date, title)
  select ${lit(SRC)} || '-aw-' || g, 'https://www.usaspending.gov/award/' || ${lit(SRC)} || '-aw-' || g, 'x', 'https://api.usaspending.gov', 'live', 'Rural Mill ' || g,
         '{small_business}', 1500000 * g + 1500000, 2025, '{10.351}', 'TX', date '2025-03-01' + g, 'Rural equipment award ' || g
  from generate_series(1, 3) g;
  insert into public.grant_award_links (award_id, opportunity_id, match_level) select id, v_grant, 'program' from public.grant_awards where source_id like ${lit(`${SRC}-aw-%`)};
  insert into public.grant_ai_use_rules (opportunity_id, owner_agency_id, rule, section_id, quote, source_url, item_id, approved_at)
  values (v_grant, v_agency, 'allowed', v_section, ${lit(QUOTE)}, ${lit(NOFO_URL)}, v_item, now());
  -- the program details a brief claim cites (P3 Task 43a): nothing the agency sells
  insert into public.grant_program_details (opportunity_id, eligible_expense_types) values (v_grant, '{equipment}');
end $$`);
    // the grant may not cover the agency's services (an agency setting another spec left would block the packet, disclosure_missing)
    expect(one(`select private.grant_may_cover_services(o.id, c.agency_id) as covers from grant_opportunities o, clients c
      where o.source_id = ${lit(SRC)} and c.id = ${j.clientId}`)).toEqual({ covers: false });
    j.workspaceId = one<{ id: number }>(`select w.id from grant_workspaces w join companies k on k.id = w.company_id where k.name = ${lit(COMPANY)}`).id;

  }

  async function seedApplication() {
    // the application, checked and assessed by the grant worker's own re-check (Eligible), then waiting at strategy approval
    seed(`insert into public.grant_applications (client_id, workspace_id, opportunity_id, stage)
      select ${j.clientId}, ${j.workspaceId}, id, 'eligibility_review' from public.grant_opportunities where source_id = ${lit(SRC)}`);
    j.appId = one<{ id: number }>(`select id from grant_applications where workspace_id = ${j.workspaceId}`).id;
    sql(`select private.grant_recheck_enqueue(${j.appId}, ${j.clientId}, 'manual')`);
    await work();
    expect(one(`select eligibility_decision, latest_assessment_id is not null as assessed from grant_applications where id = ${j.appId}`))
      .toEqual({ eligibility_decision: "eligible", assessed: true });
    sql(`update public.grant_applications set stage = 'strategy_approval' where id = ${j.appId}`);

    // the approved Proceed brief: a claim per kind of reference (a program one among them), an agency's missing item, and one claim removed
    sql(`do $$
declare
  a public.grant_applications;
  v_owner uuid := (select id from auth.users where email = ${lit(o.ownerEmail)});
  v_award bigint := (select min(id) from public.grant_awards where source_id like ${lit(`${SRC}-aw-%`)});
  v_profile bigint; v_item0 bigint; v_finding bigint; v_fact bigint; v_brief bigint; v_c1 bigint; v_c2 bigint; v_c3 bigint; v_c5 bigint;
begin
  select x.* into a from public.grant_applications x where x.id = ${j.appId};
  select id into v_profile from public.grant_funder_profiles where opportunity_id = a.opportunity_id;
  select id into v_item0 from public.grant_profile_items where profile_id = v_profile and position = 0;
  select id into v_finding from public.grant_eligibility_findings where check_id = a.latest_check_id and kind = 'registration' and outcome = 'met';
  select id into v_fact from public.grant_facts where workspace_id = a.workspace_id and field_key = 'registrations';
  if v_finding is null then
    raise exception 'the check holds no met registration finding';
  end if;
  insert into public.grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, profile_id, profile_inputs_hash,
       opportunity_hash, eligibility_check_id, facts_used, awards_used, recommendation_proposed, recommendation_cap, recommendation, professional_points, professional_review,
       approved_by, approved_at)
  values (a.client_id, a.workspace_id, a.id, a.opportunity_id, 1, 'approved', encode(sha256(convert_to(${lit(`brief-${SRC}`)}, 'UTF8')), 'hex'), now(), v_profile,
          (select inputs_hash from public.grant_funder_profiles where id = v_profile), (select content_hash from public.grant_opportunities where id = a.opportunity_id),
          a.latest_check_id,
          (select jsonb_agg(jsonb_build_object('id', f.id, 'state', f.state, 'confirmed_at', f.confirmed_at, 'evidence_gone', false)) from public.grant_facts f where f.workspace_id = a.workspace_id),
          jsonb_build_array(jsonb_build_object('award_id', v_award, 'rule', 'same program')), 'proceed', 'proceed', 'proceed', '["federal_award"]', 'recorded', v_owner, now())
  returning id into v_brief;
  insert into public.grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin, needs)
  values (a.client_id, a.workspace_id, v_brief, 'eligibility', 0, 'verified_fact', 'The customer is active in SAM.gov.', 'code', 'none') returning id into v_c1;
  insert into public.grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin, needs)
  values (a.client_id, a.workspace_id, v_brief, 'criteria', 0, 'official_requirement', ${lit(S.criterion)}, 'code', 'none') returning id into v_c2;
  insert into public.grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin, needs)
  values (a.client_id, a.workspace_id, v_brief, 'positioning', 0, 'reasonable_analysis', 'Lead with the jobs, since the narrative is scored.', 'model', 'none') returning id into v_c3;
  insert into public.grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin, needs, needed_other)
  values (a.client_id, a.workspace_id, v_brief, 'missing_evidence', 0, 'missing_evidence', 'A person''s check of the registration rule.', 'code', 'agency', 'A person''s check of this rule');
  insert into public.grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin, needs, removed_by, removed_at, remove_note)
  values (a.client_id, a.workspace_id, v_brief, 'strengths', 0, 'reasonable_analysis', 'The firm is the strongest in the county.', 'model', 'none', v_owner, now(),
          'Not supported by the research.') returning id into v_c5;
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, finding_id) values (a.client_id, a.workspace_id, v_brief, v_c1, 'finding', v_finding);
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, fact_id) values (a.client_id, a.workspace_id, v_brief, v_c1, 'fact', v_fact);
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, profile_item_id) values (a.client_id, a.workspace_id, v_brief, v_c2, 'profile_item', v_item0);
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, section_id, quote, char_start, char_end)
  select a.client_id, a.workspace_id, v_brief, v_c2, 'section', section_id, quote, char_start, char_end from public.grant_profile_items
  where profile_id = v_profile and position in (0, 8) order by id;
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, program_id) values (a.client_id, a.workspace_id, v_brief, v_c2, 'program', a.opportunity_id);
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, ref_claim_id) values (a.client_id, a.workspace_id, v_brief, v_c3, 'claim', v_c2);
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, ref_claim_id) values (a.client_id, a.workspace_id, v_brief, v_c3, 'claim', v_c5);
  insert into public.grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, award_id) values (a.client_id, a.workspace_id, v_brief, v_c3, 'award', v_award);
end $$`);
    // the sign-offs an approval as Proceed asks for (GR040), so Phase 3's guide is done as it is on a real one
    sql(`insert into public.grant_step_signoffs (client_id, workspace_id, application_id, step_key, kind, person_name, person_role, note, points_acknowledged)
      select a.client_id, a.workspace_id, a.id, s.k, s.kind, 'Ines Synthetic', s.r, 'Confirmed on a call (synthetic).', s.points::jsonb
      from public.grant_applications a, (values ('objectives', 'client_confirmed', 'Owner', '[]'), ('budget', 'client_confirmed', 'Owner', '[]'),
        ('professional', 'professional_reviewed', 'Grant professional', '["federal_award"]')) s (k, kind, r, points) where a.id = ${j.appId}`);
  }

  async function teardown() {
    await j.claude?.close();
    await removeAll();
    for (const email of [o.staffEmail, o.ownerEmail]) await deleteUserByEmail(email);
  }

  // ---------------------------------------------------------------- the steps

  // one person in a window of their own
  async function asPerson(browser: Browser, who: Credentials, run: (page: Page) => Promise<void>) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await loginWithMfa(page, who);
    await run(page);
    await context.close();
  }
  const asOwner = (browser: Browser, run: (page: Page) => Promise<void>) => asPerson(browser, j.owner, run);
  const status = (page: Page) => region(page, "Status and approval");

  // builds the strategy brief with the Strategy page's button (its spend question first) and the worker; the brief is ready, its cap Proceed
  async function buildBrief(page: Page, button: "Build the strategy brief" | "Build the brief again") {
    await page.getByRole("main").getByRole("button", { name: button }).click();
    const dialog = page.getByRole("dialog", { name: "Build the strategy brief?" });
    await expect(dialog).toContainText("This will use part of this month's AI allowance. Continue?");
    await dialog.getByRole("button", { name: "Build the brief" }).click();
    await expect(page.getByRole("status").filter({ hasText: "The brief is being built" })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await work();
    expect(one(`select status, recommendation_cap, fail_code from grant_strategy_briefs where application_id = ${j.appId} order by version desc limit 1`))
      .toEqual({ status: "ready", recommendation_cap: "proceed", fail_code: null });
    await open(page, strategy());
    await expect(status(page)).toContainText("Ready. Check each statement and its sources, record the client's confirmations, then submit it for approval.");
    await check(page);
  }
  // the client's confirmations of this build and a grant professional's review of every point it lists, then Submit for approval
  async function confirmAndSubmit(page: Page) {
    const confirmations = region(page, "Client confirmations and review");
    const record = async (name: string, note: string) => {
      await confirmations.locator("summary", { hasText: name }).click();
      const form = page.getByRole("form", { name });
      for (const box of await form.getByRole("checkbox").all()) await box.check();
      await form.getByLabel("Who confirmed it").fill("Ines Synthetic");
      await form.getByLabel("Their role").fill("Owner of the mill");
      await form.getByLabel("How it was confirmed (required)").fill(note);
      await form.getByRole("button", { name: "Record it" }).click();
      await expect(form).toBeHidden({ timeout: PAGE_LOAD_MS });
    };
    await record("Client confirmation of the objectives", "Read the objectives to the owner on a call (synthetic).");
    await record("Client confirmation of the budget", "The owner approved the budget by email (synthetic).");
    if ((await confirmations.locator("summary", { hasText: "Grant professional's review" }).count()) > 0) {
      await record("Grant professional's review", "A grant professional read each point (synthetic).");
      await expect(confirmations).toContainText("Reviewed by a grant professional.");
    }
    const accept = confirmations.locator("summary", { hasText: /^Record that the client accepts it$/ });
    while ((await accept.count()) > 0) { // a missing item of the client's, accepted as it is
      const label = (await accept.first().getAttribute("aria-label"))!;
      await accept.first().click();
      const form = page.getByRole("form", { name: label });
      await form.getByLabel("Who confirmed it").fill("Ines Synthetic");
      await form.getByLabel("Their role").fill("Owner of the mill");
      await form.getByLabel("How it was confirmed (required)").fill("The owner accepts it as it is (synthetic).");
      await form.getByRole("button", { name: "Record it" }).click();
      await expect(form).toBeHidden({ timeout: PAGE_LOAD_MS });
    }
    await page.getByRole("button", { name: "Submit for approval" }).click();
    await expect(page.getByRole("status").filter({ hasText: "The owners and admins are told it waits for" }).first()).toBeVisible({ timeout: PAGE_LOAD_MS });
    await check(page);
  }
  async function approveProceed(page: Page) {
    await open(page, strategy());
    await check(page);
    const form = page.getByRole("form", { name: "Approve the brief" });
    await form.getByRole("radio", { name: /^Proceed/ }).check();
    await form.getByLabel("Note").fill("Read every statement against its source (synthetic).");
    await form.getByRole("button", { name: "Approve" }).click();
    await expect(form).toHaveCount(0, { timeout: PAGE_LOAD_MS });
    await work(); // the approval's re-check
  }

  // a confirmed fact is edited on the customer's Evidence page, as a person does (a new confirmed version that replaces it), which makes the brief that
  // rests on it out of date and queues a re-check
  async function editFact(page: Page, title: string, fill: (form: Page) => Promise<void>, note: string) {
    await open(page, `/clients/${j.clientId}/grants/customers/${j.workspaceId}/evidence`);
    await page.getByRole("region", { name: /^Confirmed/ }).getByRole("button", { name: `Edit: ${title}` }).click();
    await fill(page);
    await page.getByLabel(`How you checked it: ${title}`).fill(note);
    await page.getByRole("button", { name: `Save edit: ${title}` }).click();
    await expect(page.getByRole("region", { name: /^(Confirmed|Expired)/ }).filter({ hasText: note })).toHaveCount(1, { timeout: PAGE_LOAD_MS }); // past its end date it is listed as expired
  }
  // the pages of the writing beside the Writing page itself, as their paths under it
  const writingPages = () => ["plan", "budget", "review", `sections/${one<{ id: number }>(`select s.id from grant_proposal_sections s join grant_proposals p on p.id = s.proposal_id
    where p.application_id = ${j.appId} order by s.position limit 1`).id}`];
  const editType = (page: Page, note = "The new filing (synthetic)") =>
    editFact(page, "Type of organization", async (p) => { await p.getByLabel("Type of organization", { exact: true }).selectOption("llc"); }, note);
  const editAmount = (page: Page, dollars: string) =>
    editFact(page, "Amount wanted", async (p) => { await p.getByLabel("Amount wanted (USD)", { exact: true }).fill(dollars); }, `The owner asks for ${dollars} (synthetic)`);

  // while a check is queued: the application, Strategy and Writing pages all say it runs, and none offers what the database would refuse (GR058)
  async function checking(page: Page, name?: string) {
    await applicationGuide(page, CHECKING.title, null, name && `${name}-application`);
    await open(page, strategy());
    await expect(status(page)).toContainText(`${CHECKING.title}. ${CHECKING.why}`);
    await expect(page.getByRole("button", { name: /^Build the|^Submit for/ })).toHaveCount(0);
    await check(page, name && `${name}-strategy`);
    await open(page, writing());
    await expect(current(page).getByRole("note")).toContainText(`${CHECKING.title}. ${CHECKING.why}`);
    await expect(page.getByRole("button", { name: "Take the new research" })).toHaveCount(0);
    await check(page, name && `${name}-writing`);
  }

  // S chooses the lead and plans the dates and the funder's documents (B1), as the guide asks before the writing
  async function prepare(page: Page) {
    await applicationGuide(page, "Choose a lead", "Go to Team and dates");
    const team = region(page, "Team and dates");
    await team.getByLabel("Lead", { exact: true }).selectOption({ label: `Me (${o.staffEmail})` });
    await team.getByRole("button", { name: "Choose lead" }).click();
    await expect(team.getByRole("status")).toContainText("Saved.");
    await applicationGuide(page, "Plan the dates", "Go to Team and dates");
    await team.getByRole("button", { name: "Plan the dates" }).click();
    await expect(team.getByRole("status")).toHaveText("Planned 4 dates.");
    await applicationGuide(page, "Add what the funder asks for", "Go to Documents checklist");
    const checklist = region(page, "Documents checklist");
    await checklist.getByRole("button", { name: "Add 1 to the checklist" }).click();
    await expect(checklist.getByRole("status")).toContainText("Added 1 item");
  }

  // Start writing takes Phase 3's research (origin phase3, live, taken by S) and builds the plan, which S confirms
  async function startWriting(page: Page) {
    await applicationGuide(page, "Write the application", "Start writing");
    await page.getByRole("main").getByRole("link", { name: "Writing", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${writing()}$`), { timeout: PAGE_LOAD_MS });
    await hydrated(page);
    const now = current(page);
    await expect(now).toContainText("Start writing");
    await expect(page.getByRole("note").filter({ hasText: "Test data" })).toHaveCount(0); // live research
    await check(page);
    await now.getByRole("button", { name: "Start writing" }).click();
    await expect(page).toHaveURL(new RegExp(`${writing()}/plan$`), { timeout: PAGE_LOAD_MS });
    await hydrated(page);
    const staffId = one<{ id: string }>(`select id from auth.users where email = ${lit(o.staffEmail)}`).id;
    expect(one(`select origin, data_origin, taken_by from grant_writer_inputs where application_id = ${j.appId} and superseded_at is null`))
      .toEqual({ origin: "phase3", data_origin: "live", taken_by: staffId });
    await expect(page.getByRole("note").filter({ hasText: "Test data" })).toHaveCount(0);
    const unplaced = page.getByRole("region", { name: /^Not yet placed/ });
    if ((await unplaced.count()) > 0) {
      for (const field of await unplaced.getByLabel("Or say how the sections answer it").all()) await field.fill("Every section answers it together (synthetic).");
      await unplaced.getByRole("button", { name: "Save" }).click();
      await expect(unplaced.getByRole("status")).toHaveText("Saved.");
    }
    await check(page);
    await page.getByRole("button", { name: "Confirm plan" }).click();
    await expect(page).toHaveURL(new RegExp(`${writing()}$`), { timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await expect(now).toContainText("Write each section");
    await expect(now).toContainText("Draft each section from the verified facts, then read it."); // full drafting: the allowed rule
    await applicationGuide(page, "Write the application", `Open ${SECTION}`);
  }

  // the brief again, where the application stands (bridge B6): built on the Strategy page, confirmed and submitted by S, approved by O; no stage moves
  async function briefAgain(page: Page, browser: Browser, name?: string) {
    const at = () => one<{ stage: string; n: number }>(`select stage, (select count(*)::int from grant_application_events e where e.application_id = a.id) as n from grant_applications a where id = ${j.appId}`);
    const before = at();
    await applicationGuide(page, "Build the strategy brief", "Build the brief again", name && `${name}-application-held`);
    await region(page, "What to do next").getByRole("link", { name: "Build the brief again" }).click();
    await expect(page).toHaveURL(new RegExp(`${strategy()}(#.*)?$`), { timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await expect(status(page)).toContainText("Build it again. Once it is approved, take the new research on the Writing page.");
    await check(page, name && `${name}-strategy-stale`);
    await buildBrief(page, "Build the brief again");
    await confirmAndSubmit(page);
    expect(at()).toEqual(before);
    await asOwner(browser, async (owner) => {
      await open(owner, `/clients/${j.clientId}/grants/review`); // the review queue names it
      await expect(owner.getByRole("main")).toContainText(GRANT);
      await approveProceed(owner);
      await open(owner, strategy());
      await expect(status(owner)).toContainText("Approved: Proceed");
      await expect(status(owner)).toContainText("If the research changed, take the new research there.");
      await check(owner, name && `${name}-strategy-approved`);
    });
    expect(at()).toEqual(before); // the stage never moved
  }

  // the Take the new research button as a page left open offers it, while the brief goes stale again in another tab: refused in GR100's words, with the
  // step that comes first (the check that runs) as its link
  async function refusedTake(page: Page) {
    await open(page, writing());
    const take = current(page).getByRole("button", { name: "Take the new research" });
    await expect(take).toBeVisible();
    const tab = await page.context().newPage();
    await editType(tab, "The filing again (synthetic)");
    await tab.close();
    await take.click();
    await expect(page.locator("#take-research-error")).toHaveText(GR100);
    await expect(current(page).getByRole("link", { name: "Open the application" })).toHaveAttribute("href", application());
    await work();
  }

  // at drafting, with nothing held back: Take the new research, from the Writing page (the guide's step is the first of the writing's not done yet)
  async function takeResearch(page: Page, step = "Write the application") {
    await applicationGuide(page, step, "Take the new research");
    await open(page, writing());
    await expect(current(page).getByRole("note")).toHaveText(CHANGED);
    await current(page).getByRole("button", { name: "Take the new research" }).click();
    await expect(page.getByText(CHANGED)).toHaveCount(0, { timeout: PAGE_LOAD_MS });
  }

  // bridge B6: a fact changed while the application is being written (drafting). Phase 3 holds the new research back; the pages name the same order and
  // link it: the check that runs, the brief again, then the research
  async function wayBack(page: Page, browser: Browser, o: { refused?: boolean } = {}) {
    await editType(page);
    await checking(page, "b6-checking");
    await work(); // the re-check the edit queued: still Eligible
    expect(one(`select stage, eligibility_decision from grant_applications where id = ${j.appId}`)).toEqual({ stage: "drafting", eligibility_decision: "eligible" });
    await open(page, writing());
    const now = current(page);
    await expect(region(page, "Research and AI rule").getByRole("note")).toHaveText(HELD);
    await expect(now.getByRole("note")).toHaveText(HELD);
    await expect(page.getByRole("button", { name: "Take the new research" })).toHaveCount(0); // it would be refused
    await check(page, "b6-writing-held");
    // every page of the writing says the same, with the same link, and none offers the take (fix round 1, I6)
    for (const path of writingPages()) {
      await open(page, `${writing()}/${path}`);
      const held = page.getByRole("note").filter({ hasText: HELD });
      await expect(held.getByRole("link", { name: "Build the brief again" })).toHaveAttribute("href", strategy());
      await expect(page.getByRole("button", { name: "Take the new research" })).toHaveCount(0);
      await check(page, `b6-${path.split("/")[0]}-held`);
    }
    await briefAgain(page, browser, "b6");
    if (o.refused) {
      await refusedTake(page);
      await briefAgain(page, browser);
    }
    await takeResearch(page);
    await expect(now).toContainText("Write each section");
    expect(localQuery<{ current: boolean; edited: boolean }>(`select superseded_at is null as current, packet::text like ${lit(`%${EDITED}%`)} as edited
      from grant_writer_inputs where application_id = ${j.appId} order by id`)).toEqual([{ current: false, edited: false }, { current: true, edited: true }]);
    await check(page);
  }

  // the section's draft (the spend question first); the worker writes it from the stand-in's answer, every sentence traced
  async function draft(page: Page) {
    await open(page, writing());
    await current(page).getByRole("link", { name: `Open ${SECTION}` }).click();
    await expect(page.getByRole("heading", { level: 1, name: SECTION })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await check(page);
    await page.getByRole("button", { name: "Draft this section" }).click();
    const ask = page.getByRole("dialog", { name: `Draft ${SECTION}?` });
    await expect(ask).toContainText(ASK);
    await ask.getByRole("button", { name: "Yes, write it" }).click();
    await expect(ask).toHaveCount(0);
    await work();
    await page.reload();
    await hydrated(page);
    await expect(sentence(page, 1).getByRole("textbox")).toHaveValue(FRAMING);
    await expect(sentence(page, 2).getByRole("textbox")).toHaveValue(FACT_SENTENCE);
    await expect(sentence(page, 3).getByRole("textbox")).toHaveValue(S.criterion);
    await expect(page.getByRole("main")).not.toContainText("could not be traced to a source");
    await expect(page.getByRole("list", { name: /^Problems with sentence / })).toHaveCount(0);
    await check(page);
  }

  // the budget by hand: one line, its note at confirmation, confirmed (`again`: a new one, on research taken since the last)
  async function budget(page: Page, again = false) {
    await open(page, writing());
    await expect(current(page)).toContainText("Build the budget");
    await current(page).getByRole("link", { name: again ? "Open the budget" : "Build the budget" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Budget" })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await page.getByLabel("Budget periods").selectOption("1");
    await page.getByRole("button", { name: again ? "Start a new budget" : "Start the budget" }).click();
    await expect(page.getByRole("main")).toContainText("No budget lines yet.", { timeout: PAGE_LOAD_MS });
    await page.locator("summary", { hasText: "Add a line" }).click();
    const add = page.getByRole("form", { name: "Add a line" });
    await add.getByLabel("What it pays for").fill(LINE);
    await add.getByLabel("Quantity").fill("4");
    await add.getByLabel("Counted in").fill("machines");
    await add.getByLabel("Unit cost, in dollars").fill("10000");
    await add.getByLabel("Where the amount comes from").selectOption("staff_entry");
    await add.getByRole("button", { name: "Add the line" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Added." })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await expect(page.getByRole("region", { name: "Totals" })).toContainText("$40,000.00");
    await check(page);
    await page.getByRole("button", { name: "Confirm budget" }).first().click();
    const confirm = page.getByRole("dialog", { name: "Confirm the budget?" });
    await confirm.getByLabel(`Note for \u201C${LINE}\u201D`).fill("The narrative explains the milling equipment (synthetic).");
    await confirm.getByRole("button", { name: "Confirm budget" }).click();
    await expect(page.getByRole("main")).toContainText("Next step: The budget is confirmed.", { timeout: PAGE_LOAD_MS });
  }

  // the review (the spend question first); the worker reviews the criterion from the stand-in's answer
  async function review(page: Page) {
    await applicationGuide(page, "Our own review", "Open the review");
    await open(page, writing());
    await expect(current(page)).toContainText("Review the draft");
    await current(page).getByRole("link", { name: "Open the review" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Review" })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await page.getByRole("button", { name: "Ask for a review" }).click();
    const dialog = page.getByRole("dialog", { name: "Ask for a review?" });
    await expect(dialog).toContainText(ASK);
    await dialog.getByRole("button", { name: /^Yes, review/ }).click();
    await expect(dialog).toHaveCount(0);
    await work();
    await page.reload();
    await hydrated(page);
    await expect(page.getByRole("region", { name: "Where it stands" })).toContainText("Internal practice score: 30 of 30 points assessed.");
    await check(page);
  }

  // S sends the text back to drafting from the Writing page, with why
  async function sendBack(page: Page, note: string) {
    await open(page, `${writing()}#send-back`);
    await page.locator("#send-back summary", { hasText: "Send back to drafting" }).first().click();
    const form = page.getByRole("form", { name: "Send back to drafting" });
    await form.getByLabel("Why").fill(note);
    await form.getByRole("button", { name: "Send back to drafting" }).click();
    await expect(page.getByText("Stage: Drafting")).toBeVisible({ timeout: PAGE_LOAD_MS });
  }

  // O sends it to internal review, waives every professional point and ticks the hand checks
  async function internalReview(page: Page) {
    await open(page, writing());
    const now = current(page);
    await expect(now).toContainText("Review the draft");
    await now.getByRole("button", { name: "Send to internal review" }).click();
    const send = page.getByRole("dialog", { name: "Send to internal review?" });
    await axe(page);
    await send.getByRole("button", { name: "Yes, send it" }).click();
    await expect(page.getByText("Stage: Internal review")).toBeVisible({ timeout: PAGE_LOAD_MS });
    await expect(now).toContainText("Grant professional review");
    await applicationGuide(page, "Our own review", "Record the review or waive it");
    await open(page, writing());
    await now.getByRole("link", { name: "Record the review or waive it" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Release and files" })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await expect(page.getByRole("note").filter({ hasText: "Test data" })).toHaveCount(0);
    await check(page);
    const points = page.getByRole("region", { name: "Grant professional review" });
    await points.locator("summary", { hasText: "Waive the review" }).click();
    const waiver = points.getByRole("form", { name: "Waive the review" });
    for (const box of await waiver.getByRole("checkbox").all()) await box.check();
    await waiver.getByLabel("Your name").fill("Olive Owner");
    await waiver.getByLabel("Your role").fill("Owner");
    await waiver.getByLabel("Why the review is waived").fill("Waived to walk the live journey (synthetic).");
    await waiver.getByRole("button", { name: "Waive the review" }).click();
    await expect(points).toContainText("Waived by Olive Owner, Owner", { timeout: PAGE_LOAD_MS });
    await expect(points).not.toContainText("Not covered yet");

    // the checks by hand, ticked (the page limit no section takes, among them)
    const checks = page.getByRole("region", { name: "Checks by hand" });
    const tick = checks.getByRole("form", { name: "Record the checks" });
    await expect(tick).toContainText("The project narrative may not exceed ten pages.");
    for (const box of await tick.getByRole("checkbox").all()) await box.check();
    await tick.getByLabel("Your name").fill("Olive Owner");
    await tick.getByLabel("Your role").fill("Owner");
    await tick.getByLabel("What you checked").fill("Counted the pages in the funder's form (synthetic).");
    await tick.getByRole("button", { name: "Record the checks" }).click();
    const items = checks.getByRole("list", { name: "Items to check by hand" });
    await expect(items).toContainText("Checked by Olive Owner, Owner", { timeout: PAGE_LOAD_MS });
    await expect(items).not.toContainText("Not checked yet");
    await check(page);
  }

  // the release: the package built, checked and stored, the application moved to client review; returns the stored package. `words`: what became of it,
  // said once in the page's status line (`said`) and kept in the section (`kept`); by itself it is the next version (bridge B4)
  async function release(page: Page, words = RELEASED(1)) {
    await applicationGuide(page, "Release to the client", "Release to the client");
    await open(page, `${writing()}/approve`);
    const section = page.getByRole("region", { name: "Release to the client" });
    await expect(section).toContainText("Every check passes on the current text.");
    const form = section.getByRole("form", { name: "Release to the client" });
    await form.getByLabel("What was checked before the release").fill(RELEASE_NOTE);
    await form.getByRole("button", { name: "Release to the client" }).click();
    const sure = page.getByRole("dialog", { name: "Release to the client?" });
    await axe(page);
    await sure.getByRole("button", { name: "Yes, release it" }).click();
    await expect(section).toContainText("Released to the client on", { timeout: 60_000 });
    await expect(page.getByRole("status").filter({ hasText: `Released to the client. ${words.said}` })).toBeVisible();
    await expect(section).toContainText(words.kept);
    await expect(section.getByRole("link", { name: "Go to Versions and client approval" })).toHaveAttribute("href", `${application()}#ops-versions`);
    await expect(page.getByText("Stage: Client review")).toBeVisible();
    expect(one(`select stage from grant_applications where id = ${j.appId}`)).toEqual({ stage: "client_review" });
    const stored = one<{ id: number; content_hash: string; workspace_id: number; kind: string }>(`select e.id, e.content_hash, d.workspace_id, d.kind
      from grant_exports e join grant_proposals p on p.id = e.proposal_id join grant_documents d on d.id = e.grant_document_id
      where p.application_id = ${j.appId} and e.purpose = 'client_package' order by e.id desc limit 1`);
    expect(stored).toMatchObject({ workspace_id: j.workspaceId, kind: "platform_export" });
    return stored;
  }

  // the application page after the release (bridge B4): version 1 is the package, approved inside the agency by the owner with the release's note, and
  // the guide asks for the client's written approval; there is nothing left to upload or to use
  // the customer and the grant as private.grant_package_name writes them (fix round 2, M-d): fix round 3 (m7) the applicant's legal name the package
  // uses, not the CRM company's; both are ASCII here
  const packageName = (versionNo: number) => `${`${LEGAL} ${GRANT}`.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "")}-client-package-v${versionNo}.zip`;
  async function versionOfRelease(page: Page, stored: { content_hash: string }, name?: string, versionNo = 1) {
    await applicationGuide(page, "Get the client's written approval", "Go to Versions and client approval", name);
    const versions = region(page, "Versions and client approval");
    const made = versions.getByRole("list", { name: "Versions" }).getByRole("listitem", { name: `Version ${versionNo}` });
    // the name and the fingerprint of the file the client downloads, the same here and in the words they approve it with (S M-4)
    const fingerprint = stored.content_hash.slice(0, 12);
    await expect(made).toContainText(`Client package · ${packageName(versionNo)}`);
    await expect(made).toContainText(new RegExp(`Fingerprint: ${fingerprint}`), { useInnerText: true });
    await expect(made).toContainText(`Approved inside the agency by ${o.ownerEmail}`);
    await expect(made).toContainText(RELEASE_NOTE);
    await expect(made.getByRole("link", { name: "Files on the Release page" })).toBeVisible();
    await expect(versions.getByRole("button", { name: "Use the released package" })).toHaveCount(0);
    await expect(versions).toContainText(`I have read version ${versionNo} of our application`);
    await expect(versions).toContainText(`(client package ${packageName(versionNo)}, fingerprint ${fingerprint})`); // no page count
  }

  // downloads the client package from the page's Files and returns its entries; its bytes are the stored ones, under its version's name
  async function downloadPackage(page: Page, stored: { content_hash: string }, versionNo = 1) {
    const row = region(page, "Files").getByRole("listitem").filter({ hasText: "Client package, ZIP" }).first();
    await expect(row).toContainText("Stored for the client");
    await expect(row).not.toContainText("Test data");
    const download = page.waitForEvent("download");
    await row.getByRole("button", { name: /^Download/ }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe(packageName(versionNo));
    await expect(row.getByRole("status")).toHaveText("Downloaded.");
    const bytes = new Uint8Array(readFileSync(await file.path()));
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(stored.content_hash);
    return unzip(bytes);
  }

  return { j, application, writing, strategy, current, steps, applicationGuide, work, closeGrant, seedRows, seedApplication, teardown, asPerson, asOwner, buildBrief, confirmAndSubmit, approveProceed,
    prepare, startWriting, editFact, editType, editAmount, writingPages, checking, briefAgain, takeResearch, wayBack, sendBack, draft, budget, review, internalReview, release, packageName, versionOfRelease,
    downloadPackage };
}
export type LiveJourney = ReturnType<typeof liveJourney>;
