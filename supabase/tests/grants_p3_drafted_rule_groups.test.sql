begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_drafted_rules.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(85);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- FR-7 (ruling FR-bp; WL2 on EPA-OLEM-OBLR-26-02): a list of who may apply drafts ONE rule judged by hand, whatever its wording, and so do
-- several applicant types of one quote. No drafted applicant_type rule has more than one statement behind it (one statement may hold several
-- codes). A grouped rule quotes its lead-in's sentence too, and goes back to a person whichever of its statements staff remove or add.
-- Fixtures (superuser; rolled back): agency A has AA (admin) and AS (staff, assigned to the funding client FA, which has an open application
-- on grant rg-pub). Its NOFO is one document of many sections, each at its own offset and each a case:
--  * A: ten types, one per bullet, then a location sentence and one sentence naming two types. B: WL2's list in small (a definition inside the
--    first bullet, entries no code names, a note inside a bullet, then two must-meet notes). S and V: WL2's shape.
--  * D to I, P, AC, AF, AU, DF, PL, OC, W3, WD: how a list forms and ends (headings, 400 characters, a colon, two and three windows, one type per
--    line, a sentence of types before it, definitions, one too long to quote, one with no applicant type, code 25). LC, LL, Q3, TL: its quote.
--  * The texts that earlier rounds drafted too loosely: C, J to Q and W to AA (fr7-fix1-re-review.md, fr7-fix2-re-review.md), AH to AM (cases A
--    to D of fr7-round5-review.md), AN, AS, and T1 to T19 (the numbers of fr7-round7-review.md's table).
-- Each section's quotes are its own: one agency's rules are unique by kind, rule and quote, so two sections quoting the same words would
-- draft one rule.
insert into auth.users (id) values ('b0000000-0000-0000-0000-000000000002'), ('b0000000-0000-0000-0000-000000000003');
insert into agencies (name) values ('agency-a');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  cross join (values ('b0000000-0000-0000-0000-000000000002', 'admin'), ('b0000000-0000-0000-0000-000000000003', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key) select id, 'FA', 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, 'b0000000-0000-0000-0000-000000000003' from clients;
insert into companies (client_id, name) select id, 'K-FA' from clients;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_workspace_staff (client_id, workspace_id, user_id)
  select w.client_id, w.id, a.user_id from grant_workspaces w join client_assignments a on a.client_id = w.client_id;
select public.grant_opportunity_upsert(jsonb_build_object('source_key', 'grants_gov', 'source_id', 'rg-pub', 'data_origin', 'live',
  'retrieved_from', 'https://api.grants.gov', 'title', 'A rule groups grant', 'official_url', 'https://grants.gov/search-results-detail/rg-pub',
  'source_status', 'posted', 'detail', true));
insert into grant_applications (client_id, workspace_id, opportunity_id)
  select w.client_id, w.id, o.id from grant_workspaces w cross join grant_opportunities o where o.source_id = 'rg-pub';
insert into grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
  select 'program', id, 'nofo', 'RG NOFO', 'https://grants.gov/rg-pub/nofo', 'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'https://example.gov'
  from grant_opportunities where source_id = 'rg-pub';
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, encode(sha256(convert_to(source_url, 'UTF8')), 'hex'), 'read', true, '{0}', 'https://example.gov', 'live' from grant_knowledge_items where title = 'RG NOFO';
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, i.id, t.n, t.heading, t.at, t.at + char_length(t.body), encode(sha256(convert_to(t.body, 'UTF8')), 'hex'), t.body
  from grant_knowledge_items i join grant_knowledge_versions v on v.item_id = i.id
  cross join (values
    (1, 'Section A. Eligible Applicants', 0,
     'Only these types of organizations may apply: • State governments. • County governments. • City or township governments. • Special district governments. • Public housing authorities/Indian housing authorities. • Independent school districts. • Public and State controlled institutions of higher education. • Native American tribal governments (Federally recognized). • Native American tribal organizations (other than Federally recognized tribal governments). • Nonprofits having a 501(c)(3) status with the IRS, other than institutions of higher education. Applicants must be located in Ohio or Pennsylvania to apply. State governments and county governments.'),
    (2, 'Section B. Who May Apply', 10000,
     'Only these types of organizations may apply. • General Purpose Unit of Local Government. Local government means a county, borough, '
     || 'municipality, city, town, township or parish. • Land Clearance Authority or another quasi-governmental entity of a local government. '
     || '• Federally recognized Indian Tribe other than in Alaska. (The exclusion of Tribes from Alaska is statutory. Intertribal Consortia, '
     || 'comprised of eligible Indian Tribes, are eligible for funding.) • Nonprofit organization described in section 501(c)(3) of the IRC. '
     || '• Qualified community development entity as defined in section 45D of the IRC. Note, for-profit organizations are ineligible to '
     || 'receive these grants. All members of an Intertribal consortium must authorize the application.'),
    (3, 'Section C. Who Must Qualify', 20000,
     'To be eligible, applicants must meet all of the following: • Be a nonprofit organization with 501(c)(3) status; '
     || '• Serve residents of Appalachian counties; • Have an operating budget under $2 million.'),
    (4, 'Section D. Lead and Partner Applicants', 30000,
     'Lead applicants • State governments. • Federally recognized tribal governments. Partner organizations • Nonprofits. • For-profit organizations.'),
    (5, 'Section E. Two Lists', 40000,
     chr(61623) || ' Indian housing authorities. ' || chr(61623) || ' School districts. '
     || repeat('The program has a long history of support for local services. ', 8)
     || chr(61623) || ' Cities. ' || chr(61623) || ' Counties.'),
    (8, 'Section G. Plain List', 60000,
     E'Eligible applicants\nThe States\nThe counties\nThe cities'),
    (9, 'Section H. Applicants Below', 70000,
     'Eligible applicants are listed below. Other tribal organizations. • Public and State controlled institutions of higher education. • Nonprofits having a 501(c)(3) status with the IRS.'),
    (10, 'Section I. Terms', 80000,
     'Local government means a county or city of under 50,000 people. Rural area means any area outside a city or town in the State.'),
    (11, 'Section J. Requirements', 90000,
     'Eligibility Requirements: • Be a nonprofit organization with 501(c)(3) status • Serve residents of Appalachian counties'),
    (12, 'Section K. In Addition', 100000,
     'Eligible applicants are nonprofit organizations with 501(c)(3) status. In addition, each applicant must meet all of the following '
     || 'criteria. • Serve residents of Appalachian counties in Ohio • Be located in a county the ARC designates as distressed'),
    (13, 'Section L. Quoted Lead', 110000,
     'To be eligible, applicants must meet all of the following: • Be a nonprofit organization with 501(c)(3) status; '
     || '• Serve residents of eastern Appalachian counties; • Be located in a county the ARC designates as distressed.'),
    (14, 'Section M. Two Codes', 120000,
     'Applicants must meet all of the following: • Be a private institution of higher education • Have 501(c)(3) status with the '
     || 'Internal Revenue Service'),
    (15, 'Section N. Lead Applicants', 130000,
     'Only States may apply as lead applicants. Other eligible participants include • Counties and boroughs • Cities and towns'),
    (16, 'Section O. Co-applicants', 140000,
     'Lead applicants • The State governments • The tribal governments. Co-applicants • The nonprofits • The for-profit organizations'),
    (17, 'Section P. Terms in Words', 150000,
     'Local government means a county or city of under fifty thousand people. • County governments • Town or township governments'),
    (18, 'Section Q. Stray Any', 160000,
     'Funds may not be used for any of the activities in Section IV. To be eligible, applicants must meet all of the following: '
     || '• Be a nonprofit organization holding 501(c)(3) status • Serve residents of Appalachian counties in Kentucky'),
    (20, 'Section S. Who May Apply Here', 180000,
     'Only these types of organizations may apply for this grant. ' || 'Local government shall mean a county, borough, municipality, city, town, township, parish, local public authority, school district, special district, intrastate district, council of governments, and any other agency or instrumentality of a multi-, regional, or intra-State or local government, as those terms are used in this notice.' || ' • Redevelopment Agency that is '
     || 'chartered or otherwise sanctioned by a State. • Federally recognized Indian Tribal governments of the region. • Nonprofit '
     || 'organizations with tax-exempt status. • Qualified community development entity named by the Treasury. • Independent school '
     || 'districts of the region.'),
    (23, 'Section V. WL2 Real Shape', 210000, 'A. Eligible Applicants Only these types of organizations may apply for a regional assessment grant. Organization types are consistent with definitions at CERCLA § 104(k)(1) and 2 CFR § 200.1: • General Purpose Unit of Local Government. Local government means a county, borough, municipality, city, town, township, parish, local public authority, school district, special district, intrastate district or council of governments of the region. • Port Authority or another quasi-governmental entity of a General Purpose Unit of Local Government. • Federally recognized Indian Tribe of the region other than in Alaska. • Alaska Native Regional Corporation of the region. • Nonprofit organization described in section 501(c)(3) of the Code. • Qualified community development entity of the region.'),
    (24, 'Section W. Criteria Below', 220000,
     'Applicants are expected to meet the criteria below; organizations that may apply are listed in Section C: • Be a nonprofit '
     || 'organization with 501(c)(3) status in Tennessee • Serve residents of Appalachian counties in Tennessee'),
    (25, 'Section X. Needs To', 230000,
     'Who May Apply. To be eligible, an applicant needs to: • Be a nonprofit organization with 501(c)(3) status in Georgia '
     || '• Serve residents of Appalachian counties in Georgia'),
    (26, 'Section Y. Requirements For', 240000,
     'Eligibility requirements for organizations that may apply: • Be a nonprofit organization with 501(c)(3) status in Alabama '
     || '• Serve residents of Appalachian counties in Alabama'),
    (27, 'Section Z. Another List', 250000,
     'Eligible activities include: • site assessment • cleanup planning. B. Threshold Criteria. Applicants are expected to meet these '
     || 'threshold criteria. • Be a nonprofit organization with 501(c)(3) status in Maryland • Serve residents of Appalachian counties in Maryland'),
    (28, 'Section AA. Organizations That', 260000,
     'Eligible applicants are organizations that: • Have 501(c)(3) status with the IRS in New York • Serve residents of Appalachian '
     || 'counties in New York'),
    (30, 'Section AC. A Long List', 280000,
     'Eligible applicants include: • Nonprofits having a 501(c)(3) status' || repeat(' of the region', 130)
     || ' • Port authorities' || repeat(' of the valley', 130) || ' • Regional councils' || repeat(' of the basin', 130)),
    (39, 'Section AF. No Applicant Type', 310000, 'Eligible applicants: • Port districts of the coast • Levee districts of the coast'),
    (41, 'Section AH. Applicants Must', 330000,
     'Applicants must: • Be a private institution of higher education in Ohio • Have 501(c)(3) status in Ohio'),
    (42, 'Section AI. Needs To', 340000, 'To be eligible, an applicant needs to: • Be a for-profit organization • Qualify as a small business'),
    (43, 'Section AJ. A Clause', 350000,
     'Eligible applicants: • State governments of the Northeast • Nonprofit organizations that serve rural counties'),
    (44, 'Section AK. A Condition', 360000,
     'Eligible applicants: • County governments of the Northeast • Nonprofits with at least three years of experience'),
    (45, 'Section AL. A Bridging Sentence', 370000,
     'Lead applicants: • State agencies • Indian tribes. Each lead applicant applies together with one of • Nonprofits having a 501(c)(3) status with the IRS • Private colleges and universities'),
    (46, 'Section AM. A Definition That Is The Rule', 380000,
     'Eligible applicant means a nonprofit organization with 501(c)(3) status that serves residents of Appalachian counties.'),
    (47, 'Section AN. One Sentence With A Condition', 390000,
     'Eligible applicants are nonprofits and universities that serve rural counties of the South.'),
    (52, 'Section AS. Provided They', 440000,
     'Eligible applicants: • States • Counties, provided they have adopted a plan.'),
    (54, 'Section AU. A Nested List', 460000,
     'Eligible applicants: • Governments: ◦ States ◦ Counties • Nonprofits'),
    (19, 'Section PL. A Pure List', 600000,
     'Eligible applicants: • States • Counties • Cities'),
    (21, 'Section T1. A Narrower Type', 610000,
     'Eligible applicants: • Federally recognized Indian tribes • Tribal colleges and universities'),
    (22, 'Section T6. A Place', 620000,
     'Eligible applicants: • Municipalities of the Commonwealth • Nonprofit organizations of the Commonwealth'),
    (29, 'Section T9. Must Be', 630000,
     'To be eligible, an applicant must be: • A nonprofit organization; and • A private institution of higher education.'),
    (31, 'Section T11. A Place In The Lead', 640000,
     'Entities located in the Appalachian Region may apply: • Counties • Nonprofit organizations'),
    (32, 'Section T13. Subapplicants', 650000,
     'Applicants are State governments. Subapplicants are • Nonprofit organizations • School districts'),
    (33, 'Section T15. Part Of A Sentence', 660000,
     'Nonprofit organizations and small businesses that have operated in the county for two years may apply.'),
    (34, 'Section T16. Provided However', 670000,
     'Eligible applicants: • State governments; • Nonprofit organizations; provided, however, that the organization has operated for three years.'),
    (35, 'Section T17. A Wrapped Line', 680000,
     E'Eligible applicants:\n• State governments\n• Nonprofit organizations\nthat serve rural counties\nFunding is limited.'),
    (36, 'Section T18. A Statement After', 690000,
     'Eligible applicants: • State governments • Nonprofit organizations located in Ohio that serve rural counties'),
    (37, 'Section T19. A Bare Definition', 700000,
     'Eligible entity means a State or an Indian tribe.'),
    (38, 'Section DF. A Definition In A List', 710000,
     'Eligible applicants: • States of the basin • Towns of the basin. Town means a place of under 2,500 people. • Tribes of the basin • Villages of the basin'),
    (60, 'Section T10. Numbered', 720000,
     'An applicant must be: (1) a for-profit organization; and (2) a small business.'),
    (61, 'Section T12. Partner With', 730000,
     'The applicant must partner with: • A school district • A nonprofit organization'),
    (62, 'Section OC. Others', 740000,
     'Eligible applicants: • State agencies of the plain • Others named in Section IX of the notice'),
    (63, 'Section LL. A Lead-in That Does Not Fit', 750000,
     'Eligible applicants of this program are the organizations in the list that follows: • Nonprofits' || repeat(' of the hills', 125)
     || ' • Port authorities' || repeat(' of the dales', 125) || ' • Regional councils' || repeat(' of the moors', 125)),
    (64, 'Section Q3. One Quote, Three Types', 760000,
     'The program is in its fourth year. Only rural nonprofits, tribes and small businesses of the delta that have a plan may apply. Funding is limited.'),
    (65, 'Section TL. A Tail', 770000,
     E'Eligible applicants: • State governments of the delta • Nonprofit organizations of the delta with budgets under 2.5 million dollars\n (and a plan). Funding is limited.'),
    (69, 'Section LC. A Long Lead-in', 800000,
     'Applicants' || repeat(' and their parents', 20) || ': • Harbors of the sound • Marinas of the sound')
  ) t (n, heading, at, body)
  where i.title = 'RG NOFO';
-- F2: one list in two windows of the document at 50,000; the third entry is in both (the overlap), read in the first
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, i.id, w.n, 'Section F. Applicants', 50000 + w.at, 50000 + w.at + char_length(w.body), encode(sha256(convert_to(w.body, 'UTF8')), 'hex'), w.body
  from grant_knowledge_items i join grant_knowledge_versions v on v.item_id = i.id
  cross join (select 'Eligible applicants • States. • Counties. • Cities or townships. • Special districts. • School districts.' as doc,
                     'Cities or townships.' as e3) d
  cross join lateral (values (6, 0, left(d.doc, strpos(d.doc, d.e3) - 1 + char_length(d.e3))),
                             (7, strpos(d.doc, d.e3) - 1, substr(d.doc, strpos(d.doc, d.e3)))) w (n, at, body)
  where i.title = 'RG NOFO';
-- one list in three windows of the document at 780,000: no two of them hold it whole
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, i.id, w.n, 'Section W3. Applicants', 780000 + w.a - 1, 780000 + w.b - 1, encode(sha256(convert_to(substr(d.doc, w.a, w.b - w.a), 'UTF8')), 'hex'),
         substr(d.doc, w.a, w.b - w.a)
  from grant_knowledge_items i join grant_knowledge_versions v on v.item_id = i.id
  cross join (select 'Eligible applicants • States of the cape. • Counties of the cape. • Cities of the cape. • Tribes of the cape.' as doc) d
  cross join lateral (values (66, 1, strpos(d.doc, ' • Cities')), (67, strpos(d.doc, 'Counties'), strpos(d.doc, ' • Tribes')),
                             (68, strpos(d.doc, 'Cities'), char_length(d.doc) + 1)) w (n, a, b)
  where i.title = 'RG NOFO';
-- a list whose entries are read twice, in three windows of the document at 790,000
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, i.id, w.n, 'Section WD. Read Twice', 790000 + w.a - 1, 790000 + w.b - 1, encode(sha256(convert_to(substr(d.doc, w.a, w.b - w.a), 'UTF8')), 'hex'),
         substr(d.doc, w.a, w.b - w.a)
  from grant_knowledge_items i join grant_knowledge_versions v on v.item_id = i.id
  cross join (select '• Cities' || repeat(' of the fen', 150) || ' • Towns' || repeat(' of the bog', 150) || ' • Villages' || repeat(' of the moss', 130) as doc) d
  cross join lateral (values (70, 1, strpos(d.doc, ' • Towns')), (71, 3, strpos(d.doc, ' • Villages')), (72, strpos(d.doc, 'Towns'), char_length(d.doc) + 1)) w (n, a, b)
  where i.title = 'RG NOFO';
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v where v.item_id = i.id and i.title = 'RG NOFO';

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
-- security definer: these look up rows the caller may not read
create function pg_temp.profile() returns bigint language sql security definer as $$
  select f.id from public.grant_funder_profiles f join public.grant_opportunities o on o.id = f.opportunity_id where o.source_id = 'rg-pub' $$;
create function pg_temp.item(p_position int) returns bigint language sql security definer as $$
  select id from public.grant_profile_items where profile_id = pg_temp.profile() and position = p_position $$;
create function pg_temp.rule(p_position int) returns bigint language sql security definer as $$
  select id from public.grant_requirements where origin = 'document_extract' and profile_item_id = pg_temp.item(p_position) $$;
create function pg_temp.state(p_position int) returns text language sql security definer as $$
  select concat_ws(': ', review_state, review_note) from public.grant_requirements where id = pg_temp.rule(p_position) $$;
-- an eligibility statement quoting section p_n at its document offsets (the section's start plus the quote's place in its text)
create function pg_temp.req(p_pos int, p_n int, p_quote text, p_value jsonb) returns jsonb language sql security definer as $$
  select jsonb_build_object('position', p_pos, 'origin', 'extract', 'part', 'eligibility', 'claim_type', 'official_requirement', 'text', left(p_quote, 600),
    'value', p_value, 'section_id', s.id, 'quote', p_quote, 'char_start', s.char_start + strpos(s.text, p_quote) - 1,
    'char_end', s.char_start + strpos(s.text, p_quote) - 1 + char_length(p_quote), 'page', 1, 'occurrences', 1, 'support', 'code')
  from public.grant_knowledge_sections s join public.grant_knowledge_items i on i.id = s.item_id where i.title = 'RG NOFO' and s.section_no = p_n;
$$;
create function pg_temp.codes(variadic p text[]) returns jsonb language sql as $$
  select jsonb_build_object('kind', 'applicant_type', 'rule', jsonb_build_object('codes', to_jsonb(p))) $$;
grant execute on function pg_temp.as_user(text), pg_temp.profile(), pg_temp.item(int), pg_temp.rule(int), pg_temp.state(int) to authenticated, service_role;

set local role service_role;
select public.grant_profile_save(jsonb_build_object('opportunity_id', (select id from public.grant_opportunities where source_id = 'rg-pub'),
  'data_origin', 'live', 'sections_read', 2, 'sections_total', 2,
  'source_version_ids', jsonb_build_array((select current_version_id from public.grant_knowledge_items where title = 'RG NOFO')),
  'client_id', (select id from public.clients where name = 'FA'), 'requested_by', 'b0000000-0000-0000-0000-000000000003',
  'items', jsonb_build_array(
    pg_temp.req(0, 1, 'State governments.', pg_temp.codes('00')),
    pg_temp.req(1, 1, 'County governments.', pg_temp.codes('01')),
    pg_temp.req(2, 1, 'City or township governments.', pg_temp.codes('02')),
    pg_temp.req(3, 1, 'Special district governments.', pg_temp.codes('04')),
    pg_temp.req(4, 1, 'Public housing authorities/Indian housing authorities.', pg_temp.codes('08')),
    pg_temp.req(5, 1, 'Independent school districts.', pg_temp.codes('05')),
    pg_temp.req(6, 1, 'Public and State controlled institutions of higher education.', pg_temp.codes('06')),
    pg_temp.req(7, 1, 'Native American tribal governments (Federally recognized).', pg_temp.codes('07')),
    pg_temp.req(8, 1, 'Native American tribal organizations (other than Federally recognized tribal governments).', pg_temp.codes('11')),
    pg_temp.req(9, 1, 'Nonprofits having a 501(c)(3) status with the IRS, other than institutions of higher education.', pg_temp.codes('12')),
    pg_temp.req(10, 1, 'Applicants must be located in Ohio or Pennsylvania to apply.', '{"kind": "location", "rule": {"states": ["OH", "PA"]}}'),
    pg_temp.req(11, 1, 'State governments and county governments.', pg_temp.codes('00')),
    pg_temp.req(12, 1, 'State governments and county governments.', pg_temp.codes('01')),
    pg_temp.req(13, 2, 'Local government means a county, borough, municipality, city, town, township or parish.', pg_temp.codes('01', '02', '04', '05', '08')),
    pg_temp.req(14, 2, 'Land Clearance Authority or another quasi-governmental entity of a local government.', '{"kind": "other", "rule": {}}'),
    pg_temp.req(15, 2, 'Federally recognized Indian Tribe other than in Alaska.', pg_temp.codes('07')),
    pg_temp.req(16, 2, 'Intertribal Consortia, comprised of eligible Indian Tribes, are eligible for funding.', '{"kind": "other", "rule": {}}'),
    pg_temp.req(17, 2, 'Nonprofit organization described in section 501(c)(3) of the IRC.', pg_temp.codes('12')),
    pg_temp.req(18, 2, 'Qualified community development entity as defined in section 45D of the IRC.', '{"kind": "other", "rule": {}}'),
    pg_temp.req(19, 2, 'Note, for-profit organizations are ineligible to receive these grants.', '{"kind": "for_profit", "rule": {"for_profit": false}}'),
    pg_temp.req(20, 2, 'All members of an Intertribal consortium must authorize the application.', '{"kind": "other", "rule": {}}'),
    pg_temp.req(21, 3, 'Be a nonprofit organization with 501(c)(3) status;', pg_temp.codes('12')),
    pg_temp.req(22, 3, 'Serve residents of Appalachian counties;', '{"kind": "other", "rule": {}}'),
    pg_temp.req(23, 3, 'Have an operating budget under $2 million.', '{"kind": "other", "rule": {}}'),
    pg_temp.req(24, 4, 'State governments.', pg_temp.codes('00')),
    pg_temp.req(25, 4, 'Federally recognized tribal governments.', pg_temp.codes('07')),
    pg_temp.req(26, 4, 'Nonprofits.', pg_temp.codes('12')),
    pg_temp.req(27, 4, 'For-profit organizations.', pg_temp.codes('22', '23')),
    pg_temp.req(28, 5, 'Indian housing authorities.', pg_temp.codes('08')),
    pg_temp.req(29, 5, 'School districts.', pg_temp.codes('05')),
    pg_temp.req(30, 5, 'Cities.', pg_temp.codes('02')),
    pg_temp.req(31, 5, 'Counties.', pg_temp.codes('01')),
    pg_temp.req(32, 6, 'States.', pg_temp.codes('00')),
    pg_temp.req(33, 6, 'Counties.', pg_temp.codes('01')),
    pg_temp.req(34, 6, 'Cities or townships.', pg_temp.codes('02')),
    pg_temp.req(35, 7, 'Special districts.', pg_temp.codes('04')),
    pg_temp.req(36, 7, 'School districts.', pg_temp.codes('05')),
    pg_temp.req(37, 8, 'The States', pg_temp.codes('00')),
    pg_temp.req(38, 8, 'The counties', pg_temp.codes('01')),
    pg_temp.req(39, 8, 'The cities', pg_temp.codes('02')),
    pg_temp.req(40, 9, 'Other tribal organizations.', pg_temp.codes('11')),
    pg_temp.req(41, 9, 'Public and State controlled institutions of higher education.', pg_temp.codes('06')),
    pg_temp.req(42, 9, 'Nonprofits having a 501(c)(3) status with the IRS.', pg_temp.codes('12')),
    pg_temp.req(43, 10, 'Local government means a county or city of under 50,000 people.', '{"kind": "other", "rule": {}}'),
    pg_temp.req(44, 10, 'Rural area means any area outside a city or town in the State.', '{"kind": "other", "rule": {}}'),
    pg_temp.req(45, 11, 'Be a nonprofit organization with 501(c)(3) status', pg_temp.codes('12')),
    pg_temp.req(46, 11, 'Serve residents of Appalachian counties', '{"kind": "other", "rule": {}}'),
    pg_temp.req(47, 12, 'Eligible applicants are nonprofit organizations with 501(c)(3) status.', pg_temp.codes('12')),
    pg_temp.req(48, 12, 'Serve residents of Appalachian counties in Ohio', '{"kind": "other", "rule": {}}'),
    pg_temp.req(49, 12, 'Be located in a county the ARC designates as distressed', '{"kind": "other", "rule": {}}'),
    pg_temp.req(50, 13, 'applicants must meet all of the following: • Be a nonprofit organization with 501(c)(3) status;', pg_temp.codes('12')),
    pg_temp.req(51, 13, 'Serve residents of eastern Appalachian counties;', '{"kind": "other", "rule": {}}'),
    pg_temp.req(52, 13, 'Be located in a county the ARC designates as distressed.', '{"kind": "other", "rule": {}}'),
    pg_temp.req(53, 14, 'Be a private institution of higher education', pg_temp.codes('20')),
    pg_temp.req(54, 14, 'Have 501(c)(3) status with the Internal Revenue Service', pg_temp.codes('12')),
    pg_temp.req(55, 15, 'Only States may apply as lead applicants.', pg_temp.codes('00')),
    pg_temp.req(56, 15, 'Counties and boroughs', pg_temp.codes('01')),
    pg_temp.req(57, 15, 'Cities and towns', pg_temp.codes('02')),
    pg_temp.req(58, 16, 'The State governments', pg_temp.codes('00')),
    pg_temp.req(59, 16, 'The tribal governments', pg_temp.codes('07')),
    pg_temp.req(60, 16, 'The nonprofits', pg_temp.codes('12')),
    pg_temp.req(61, 16, 'The for-profit organizations', pg_temp.codes('22', '23')),
    pg_temp.req(62, 17, 'Local government means a county or city of under fifty thousand people.', '{"kind": "other", "rule": {}}'),
    pg_temp.req(63, 17, 'County governments', pg_temp.codes('01')),
    pg_temp.req(64, 17, 'Town or township governments', pg_temp.codes('02')),
    pg_temp.req(65, 18, 'Be a nonprofit organization holding 501(c)(3) status', pg_temp.codes('12')),
    pg_temp.req(66, 18, 'Serve residents of Appalachian counties in Kentucky', '{"kind": "other", "rule": {}}'),
    pg_temp.req(70, 20, 'Local government shall mean a county, borough, municipality, city, town, township, parish, local public authority, school district, special district, intrastate district, council of governments, and any other agency or instrumentality of a multi-, regional, or intra-State or local government, as those terms are used in this notice.', pg_temp.codes('01', '02', '04', '05', '08')),
    pg_temp.req(71, 20, 'Redevelopment Agency that is chartered or otherwise sanctioned by a State.', '{"kind": "other", "rule": {}}'),
    pg_temp.req(72, 20, 'Federally recognized Indian Tribal governments of the region.', pg_temp.codes('07')),
    pg_temp.req(73, 20, 'Nonprofit organizations with tax-exempt status.', pg_temp.codes('12')),
    pg_temp.req(74, 20, 'Qualified community development entity named by the Treasury.', '{"kind": "other", "rule": {}}'),
    pg_temp.req(75, 20, 'Independent school districts of the region.', pg_temp.codes('05')),
    pg_temp.req(80, 23, 'Local government means a county, borough, municipality, city, town, township, parish, local public authority, school district, special district, intrastate district or council of governments of the region.', pg_temp.codes('01', '02', '04', '05', '08')),
    pg_temp.req(81, 23, 'Port Authority or another quasi-governmental entity of a General Purpose Unit of Local Government.', '{"kind": "other", "rule": {}}'),
    pg_temp.req(82, 23, 'Federally recognized Indian Tribe of the region other than in Alaska.', pg_temp.codes('07')),
    pg_temp.req(83, 23, 'Alaska Native Regional Corporation of the region.', pg_temp.codes('11')),
    pg_temp.req(84, 23, 'Nonprofit organization described in section 501(c)(3) of the Code.', pg_temp.codes('12')),
    pg_temp.req(85, 23, 'Qualified community development entity of the region.', '{"kind": "other", "rule": {}}'))
    || jsonb_build_array( -- a function takes at most 100 arguments
    pg_temp.req(86, 24, 'Be a nonprofit organization with 501(c)(3) status in Tennessee', pg_temp.codes('12')),
    pg_temp.req(87, 24, 'Serve residents of Appalachian counties in Tennessee', '{"kind": "other", "rule": {}}'),
    pg_temp.req(88, 25, 'Be a nonprofit organization with 501(c)(3) status in Georgia', pg_temp.codes('12')),
    pg_temp.req(89, 25, 'Serve residents of Appalachian counties in Georgia', '{"kind": "other", "rule": {}}'),
    pg_temp.req(90, 26, 'Be a nonprofit organization with 501(c)(3) status in Alabama', pg_temp.codes('12')),
    pg_temp.req(91, 26, 'Serve residents of Appalachian counties in Alabama', '{"kind": "other", "rule": {}}'),
    pg_temp.req(92, 27, 'Be a nonprofit organization with 501(c)(3) status in Maryland', pg_temp.codes('12')),
    pg_temp.req(93, 27, 'Serve residents of Appalachian counties in Maryland', '{"kind": "other", "rule": {}}'),
    pg_temp.req(94, 28, 'Have 501(c)(3) status with the IRS in New York', pg_temp.codes('12')),
    pg_temp.req(95, 28, 'Serve residents of Appalachian counties in New York', '{"kind": "other", "rule": {}}'),
    pg_temp.req(99, 30, 'Nonprofits having a 501(c)(3) status' || repeat(' of the region', 130), pg_temp.codes('12')),
    pg_temp.req(100, 30, 'Port authorities' || repeat(' of the valley', 130), '{"kind": "other", "rule": {}}'),
    pg_temp.req(101, 30, 'Regional councils' || repeat(' of the basin', 130), '{"kind": "other", "rule": {}}'),
    pg_temp.req(117, 39, 'Port districts of the coast', '{"kind": "other", "rule": {}}'),
    pg_temp.req(118, 39, 'Levee districts of the coast', '{"kind": "other", "rule": {}}'),
    pg_temp.req(121, 41, 'Be a private institution of higher education in Ohio', pg_temp.codes('20')),
    pg_temp.req(122, 41, 'Have 501(c)(3) status in Ohio', pg_temp.codes('12')),
    pg_temp.req(123, 42, 'Be a for-profit organization', pg_temp.codes('22')),
    pg_temp.req(124, 42, 'Qualify as a small business', pg_temp.codes('23')),
    pg_temp.req(125, 43, 'State governments of the Northeast', pg_temp.codes('00')),
    pg_temp.req(126, 43, 'Nonprofit organizations that serve rural counties', pg_temp.codes('12')),
    pg_temp.req(127, 44, 'County governments of the Northeast', pg_temp.codes('01')),
    pg_temp.req(128, 44, 'Nonprofits with at least three years of experience', pg_temp.codes('12')),
    pg_temp.req(129, 45, 'State agencies', pg_temp.codes('00')),
    pg_temp.req(130, 45, 'Indian tribes', pg_temp.codes('07')),
    pg_temp.req(131, 45, 'Nonprofits having a 501(c)(3) status with the IRS', pg_temp.codes('12')),
    pg_temp.req(132, 45, 'Private colleges and universities', pg_temp.codes('20')),
    pg_temp.req(133, 46, 'Eligible applicant means a nonprofit organization with 501(c)(3) status that serves residents of Appalachian counties.', pg_temp.codes('12')),
    pg_temp.req(134, 47, 'Eligible applicants are nonprofits and universities that serve rural counties of the South.', pg_temp.codes('12')),
    pg_temp.req(135, 47, 'Eligible applicants are nonprofits and universities that serve rural counties of the South.', pg_temp.codes('20')),
    pg_temp.req(144, 52, 'States', pg_temp.codes('00')),
    pg_temp.req(145, 52, 'Counties', pg_temp.codes('01')),
    pg_temp.req(148, 54, 'Governments', '{"kind": "other", "rule": {}}'),
    pg_temp.req(149, 54, 'States', pg_temp.codes('00')),
    pg_temp.req(150, 54, 'Counties', pg_temp.codes('01')),
    pg_temp.req(151, 54, 'Nonprofits', pg_temp.codes('12')),
    pg_temp.req(200, 19, 'States', pg_temp.codes('00')),
    pg_temp.req(201, 19, 'Counties', pg_temp.codes('01')),
    pg_temp.req(202, 19, 'Cities', pg_temp.codes('02')),
    pg_temp.req(203, 21, 'Federally recognized Indian tribes', pg_temp.codes('07')),
    pg_temp.req(204, 21, 'Tribal colleges and universities', pg_temp.codes('06')),
    pg_temp.req(205, 22, 'Municipalities of the Commonwealth', pg_temp.codes('02')),
    pg_temp.req(206, 22, 'Nonprofit organizations of the Commonwealth', pg_temp.codes('12')),
    pg_temp.req(207, 29, 'A nonprofit organization', pg_temp.codes('12')),
    pg_temp.req(208, 29, 'A private institution of higher education.', pg_temp.codes('20')),
    pg_temp.req(209, 31, 'Counties', pg_temp.codes('01')),
    pg_temp.req(210, 31, 'Nonprofit organizations', pg_temp.codes('12')),
    pg_temp.req(211, 32, 'State governments', pg_temp.codes('00')),
    pg_temp.req(212, 32, 'Nonprofit organizations', pg_temp.codes('12')),
    pg_temp.req(213, 32, 'School districts', pg_temp.codes('05')),
    pg_temp.req(214, 33, 'Nonprofit organizations and small businesses', pg_temp.codes('12')),
    pg_temp.req(215, 33, 'Nonprofit organizations and small businesses', pg_temp.codes('23')),
    pg_temp.req(216, 34, 'State governments', pg_temp.codes('00')),
    pg_temp.req(217, 34, 'Nonprofit organizations', pg_temp.codes('12')),
    pg_temp.req(218, 35, 'State governments', pg_temp.codes('00')),
    pg_temp.req(219, 35, 'Nonprofit organizations', pg_temp.codes('12')),
    pg_temp.req(220, 36, 'State governments', pg_temp.codes('00')),
    pg_temp.req(221, 36, 'Nonprofit organizations', pg_temp.codes('12')),
    pg_temp.req(222, 36, 'located in Ohio', '{"kind": "location", "rule": {"states": ["OH"]}}'),
    pg_temp.req(223, 37, 'Eligible entity means a State or an Indian tribe.', pg_temp.codes('00')),
    pg_temp.req(224, 37, 'Eligible entity means a State or an Indian tribe.', pg_temp.codes('07')),
    pg_temp.req(225, 38, 'States of the basin', pg_temp.codes('00')),
    pg_temp.req(226, 38, 'Towns of the basin', pg_temp.codes('02')),
    pg_temp.req(227, 38, 'Town means a place of under 2,500 people.', '{"kind": "other", "rule": {}}'),
    pg_temp.req(228, 38, 'Tribes of the basin', pg_temp.codes('07')),
    pg_temp.req(229, 38, 'Villages of the basin', pg_temp.codes('02')),
    pg_temp.req(230, 60, 'a for-profit organization', pg_temp.codes('22')),
    pg_temp.req(231, 60, 'a small business.', pg_temp.codes('23')),
    pg_temp.req(232, 61, 'A school district', pg_temp.codes('05')),
    pg_temp.req(233, 61, 'A nonprofit organization', pg_temp.codes('12')),
    pg_temp.req(234, 62, 'State agencies of the plain', pg_temp.codes('00')),
    pg_temp.req(235, 62, 'Others named in Section IX of the notice', pg_temp.codes('25')),
    pg_temp.req(236, 63, 'Nonprofits' || repeat(' of the hills', 125), pg_temp.codes('12')),
    pg_temp.req(237, 63, 'Port authorities' || repeat(' of the dales', 125), '{"kind": "other", "rule": {}}'),
    pg_temp.req(238, 63, 'Regional councils' || repeat(' of the moors', 125), '{"kind": "other", "rule": {}}'),
    pg_temp.req(239, 64, 'nonprofits, tribes and small businesses of the delta', pg_temp.codes('12')),
    pg_temp.req(240, 64, 'nonprofits, tribes and small businesses of the delta', pg_temp.codes('07')),
    pg_temp.req(241, 64, 'nonprofits, tribes and small businesses of the delta', pg_temp.codes('23')),
    pg_temp.req(242, 65, 'State governments of the delta', pg_temp.codes('00')),
    pg_temp.req(243, 65, 'Nonprofit organizations of the delta', pg_temp.codes('12')),
    pg_temp.req(244, 66, 'States of the cape.', pg_temp.codes('00')),
    pg_temp.req(245, 66, 'Counties of the cape.', pg_temp.codes('01')),
    pg_temp.req(246, 67, 'Cities of the cape.', pg_temp.codes('02')),
    pg_temp.req(247, 68, 'Tribes of the cape.', pg_temp.codes('07')),
    pg_temp.req(248, 70, 'Cities' || repeat(' of the fen', 150), pg_temp.codes('02')),
    pg_temp.req(249, 71, 'Cities' || repeat(' of the fen', 150), pg_temp.codes('02')),
    pg_temp.req(250, 71, 'Towns' || repeat(' of the bog', 150), pg_temp.codes('02')),
    pg_temp.req(251, 72, 'Towns' || repeat(' of the bog', 150), pg_temp.codes('02')),
    pg_temp.req(252, 72, 'Villages' || repeat(' of the moss', 130), pg_temp.codes('02')),
    pg_temp.req(253, 69, 'Harbors of the sound', pg_temp.codes('04')),
    pg_temp.req(254, 69, 'Marinas of the sound', pg_temp.codes('04')))));
reset role;

set local role authenticated;
select pg_temp.as_user('b0000000-0000-0000-0000-000000000003');
select lives_ok($$select public.grant_profile_review_save(pg_temp.profile(), '{"licence_checked": true}')$$, 'staff save agency A''s review');
select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
select lives_ok($$select public.grant_profile_review_approve(pg_temp.profile())$$, 'an admin of agency A approves the research');
reset role;

-- ---------------------------------------------------------------- one rule judged by hand per list, and per quote

select results_eq($$select i.position, q.kind, q.rule::text from grant_requirements q join grant_profile_items i on i.id = q.profile_item_id
                    where q.origin = 'document_extract' and q.citation_section ~ '^Section [AB]\.' order by i.position$$,
  $$values (0, 'other'::text, '{}'::text),
           (10, 'location', '{"states": ["OH", "PA"]}'),
           (11, 'other', '{}'),
           (13, 'other', '{}'),
           (19, 'for_profit', '{"for_profit": false}'),
           (20, 'other', '{}')$$,
  'a list of ten applicant types drafts one rule judged by hand, a sentence naming two types one, and "Located in OH, PA" stays its own rule; '
  || 'WL2''s list in small drafts ONE rule judged by hand, its definition included, and the must-meet notes after it stay their own rules');
select is_empty($$select d.item_ids, d.rule, d.quote
                  from private.grant_profile_drafts(pg_temp.profile(), (select id from agencies where name = 'agency-a')) d
                  where d.kind = 'applicant_type' and cardinality(d.item_ids) <> 1$$,
  'no text of this file drafts an applicant_type rule from more than one statement');
select is_empty($$select i.position from grant_profile_items i
                  left join private.grant_profile_drafts(pg_temp.profile(), (select id from agencies where name = 'agency-a')) d on i.id = any(d.item_ids)
                  where i.profile_id = pg_temp.profile() group by i.position having count(d.item_id) <> 1$$,
  'every kept eligibility statement is behind exactly one draft');
select is_empty($$select i.position, i.quote, d.quote
                  from private.grant_profile_drafts(pg_temp.profile(), (select id from agencies where name = 'agency-a')) d
                  join grant_profile_items i on i.id = any(d.item_ids) where position(i.quote in d.quote) = 0$$,
  'every statement''s quote lies inside its draft''s quote');
select is((select array_agg(i.position order by i.position)
           from private.grant_profile_drafts(pg_temp.profile(), (select id from agencies where name = 'agency-a')) d
           join grant_profile_items i on i.id = d.item_id where d.kind = 'applicant_type'),
  array[50, 55, 99, 248, 249, 250, 251, 252], 'the applicant_type rules left are single statements outside a list (L, N), and the entries of lists too long to quote whole (AC, WD)');
select results_eq($$select i.position, d.kind, cardinality(d.item_ids)
                    from private.grant_profile_drafts(pg_temp.profile(), (select id from agencies where name = 'agency-a')) d
                    join grant_profile_items i on i.id = d.item_id where i.position in (11, 134, 214, 223, 239) order by i.position$$,
  $$values (11, 'other'::text, 2), (134, 'other', 2), (214, 'other', 2), (223, 'other', 2), (239, 'other', 3)$$,
  'several applicant types of one quote are one draft, a definition''s too');
select is((select q.requirement_text from grant_requirements q where q.profile_item_id = pg_temp.item(0)),
    'Only these types of organizations may apply: • State governments. • County governments. • City or township governments. • Special district governments. • Public housing authorities/Indian housing authorities. • Independent school districts. • Public and State controlled institutions of higher education. • Native American tribal governments (Federally recognized). • Native American tribal organizations (other than Federally recognized tribal governments). • Nonprofits having a 501(c)(3) status with the IRS, other than institutions of higher education.',
  'the list''s rule quotes the funder''s words, its lead-in''s sentence through its last entry''s');
select is((select q.requirement_text from grant_requirements q where q.id = pg_temp.rule(13)),
  '• General Purpose Unit of Local Government. Local government means a county, borough, municipality, city, town, township or parish. • Land Clearance Authority or another '
  || 'quasi-governmental entity of a local government. • Federally recognized Indian Tribe other than in '
  || 'Alaska. (The exclusion of Tribes from Alaska is statutory. Intertribal Consortia, comprised of eligible Indian Tribes, are eligible for '
  || 'funding.) • Nonprofit organization described in section 501(c)(3) of the IRC. • Qualified community development entity as defined in '
  || 'section 45D of the IRC.',
  'and so does WL2''s, from the section''s own text at the document offsets of a section that does not start at 0');
select is((select count(*)::int from grant_requirements q where q.origin = 'document_extract' and q.review_state = 'pending'
             and q.citation_section ~ '^Section [AB]\. .*, page 1$'), 6, 'each is pending and cited to its section and page');

-- ---------------------------------------------------------------- how a list forms and ends (fr7-review.md F1 to F6, F11)

create function pg_temp.drafted(p_heading text) returns table (pos int, kind text, rule text) language sql security definer as $$
  select i.position, q.kind, q.rule::text from public.grant_requirements q join public.grant_profile_items i on i.id = q.profile_item_id
  where q.origin = 'document_extract' and q.citation_section like p_heading || '%' order by i.position $$;
select results_eq($$select * from pg_temp.drafted('Section C.')$$, $$values (21, 'other'::text, '{}'::text)$$,
  'F1: a must-meet list of a type and two conditions drafts one rule judged by hand, so no condition is skipped');
select results_eq($$select * from pg_temp.drafted('Section D.')$$, $$values (24, 'other'::text, '{}'::text), (26, 'other', '{}')$$,
  'F5: a heading naming partners between two lists ends the first');
select results_eq($$select * from pg_temp.drafted('Section E.')$$, $$values (28, 'other'::text, '{}'::text), (30, 'other', '{}')$$,
  'F5 and F11: more than 400 characters with no statement end a list, and the Symbol-font bullet counts as a bullet');
select results_eq($$select * from pg_temp.drafted('Section F.')$$, $$values (32, 'other'::text, '{}'::text)$$,
  'F2: a list split across two windows of one document drafts one rule');
select results_eq($$select * from pg_temp.drafted('Section G.')$$, $$values (37, 'other'::text, '{}'::text)$$,
  'F3: one type per line, with no bullet, is a list');
select results_eq($$select * from pg_temp.drafted('Section H.')$$, $$values (40, 'other'::text, '{}'::text)$$,
  'F4: a sentence of applicant types just before the list joins it, so neither refuses the other''s types');
select results_eq($$select * from pg_temp.drafted('Section I.')$$, $$values (43, 'other'::text, '{}'::text), (44, 'other', '{}')$$,
  'F6: a definition that is not of applicant types is a rule judged by hand, with a figure or without one');
select results_eq($$select * from pg_temp.drafted('Section S.')$$, $$values (70, 'other'::text, '{}'::text)$$,
  'WL2''s shape: a definition of applicant types just before a list joins it, ONE rule judged by hand that quotes the definition too');
select is((select left(q.requirement_text, 40) || ' ... ' || right(q.requirement_text, 43) from grant_requirements q where q.profile_item_id = pg_temp.item(70)),
  'Only these types of organizations may ap ... Independent school districts of the region.', 'that rule quotes from the sentence before the definition to the list''s last entry');
select results_eq($$select * from pg_temp.drafted('Section V.')$$, $$values (80, 'other'::text, '{}'::text)$$,
  'WL2''s real shape, a definition inside the first bullet, then types with a code and without one, drafts ONE rule judged by hand');
select results_eq($$select * from pg_temp.drafted('Section AC.')$$, $$values (99, 'applicant_type'::text, '{"codes": ["12"]}'::text), (100, 'other', '{}'), (101, 'other', '{}')$$,
  'a list longer than a rule''s 5,000 characters keeps each entry''s own rule, so no entry is cut from the quote');
select results_eq($$select * from pg_temp.drafted('Section AF.')$$, $$values (117, 'other'::text, '{}'::text), (118, 'other', '{}')$$,
  'a list with no applicant type is not grouped');
select results_eq($$select * from pg_temp.drafted('Section AU.')$$, $$values (148, 'other'::text, '{}'::text), (149, 'other', '{}')$$,
  'a colon ends a run: a nested list''s parent line stays its own rule, and the types under it draft one');
select results_eq($$select * from pg_temp.drafted('Section DF.')$$, $$values (225, 'other'::text, '{}'::text), (227, 'other', '{}'), (228, 'other', '{}')$$,
  'a definition that is not of applicant types is no entry, so inside a list it ends the run');
select is((select position(chr(61623) in p.prosrc) from pg_proc p where p.oid = 'private.grant_profile_drafts(bigint, bigint)'::regprocedure), 0,
  'F11: the Symbol-font bullet is written as an escape, not as an invisible character');

-- ---------------------------------------------------------------- the 13 texts of fr7-fix1-re-review.md and fr7-fix2-re-review.md

select results_eq($$select * from pg_temp.drafted('Section J.')$$, $$values (45, 'other'::text, '{}'::text)$$,
  'fix1 text 1: under "Eligibility Requirements:" the type and the condition draft one rule judged by hand');
select results_eq($$select * from pg_temp.drafted('Section K.')$$, $$values (47, 'other'::text, '{}'::text)$$,
  'fix1 text 2: a sentence of types and the conditions bulleted after it draft one rule judged by hand');
select results_eq($$select * from pg_temp.drafted('Section L.')$$, $$values (50, 'applicant_type'::text, '{"codes": ["12"]}'::text), (51, 'other', '{}'), (52, 'other', '{}')$$,
  'fix1 text 3: a type before the list whose quote says must does not join it, so the list has no applicant type and nothing is grouped');
select results_eq($$select * from pg_temp.drafted('Section M.')$$, $$values (53, 'other'::text, '{}'::text)$$,
  'fix1 text 4: two types under "must meet all" draft one rule judged by hand, never {12, 20}');
select results_eq($$select * from pg_temp.drafted('Section N.')$$, $$values (55, 'applicant_type'::text, '{"codes": ["00"]}'::text), (56, 'other', '{}')$$,
  'fix1 text 5 (F4): "Only States may apply as lead applicants" stays its own rule, apart from the list after it');
select results_eq($$select * from pg_temp.drafted('Section O.')$$, $$values (58, 'other'::text, '{}'::text), (60, 'other', '{}')$$,
  'fix1 text 6 (F5): a "Co-applicants" heading ends the lead applicants'' list');
select results_eq($$select * from pg_temp.drafted('Section P.')$$, $$values (62, 'other'::text, '{}'::text), (63, 'other', '{}')$$,
  'fix1 text 7 (F6): a definition that narrows in words, with no figure, is judged by hand');
select results_eq($$select * from pg_temp.drafted('Section Q.')$$, $$values (65, 'other'::text, '{}'::text)$$,
  'fix1 text 8: a stray "any of" changes nothing: the type and the condition draft one rule judged by hand');
select results_eq($$select * from pg_temp.drafted('Section W.')$$, $$values (86, 'other'::text, '{}'::text)$$,
  'fix2 text 1: "expected to meet the criteria below; ... may apply" drafts one rule judged by hand');
select results_eq($$select * from pg_temp.drafted('Section X.')$$, $$values (88, 'other'::text, '{}'::text)$$,
  'fix2 text 2: a "Who May Apply" heading over "needs to:" drafts one rule judged by hand');
select results_eq($$select * from pg_temp.drafted('Section Y.')$$, $$values (90, 'other'::text, '{}'::text)$$,
  'fix2 text 3: "Eligibility requirements for organizations that may apply:" drafts one rule judged by hand');
select results_eq($$select * from pg_temp.drafted('Section Z.')$$, $$values (92, 'other'::text, '{}'::text)$$,
  'fix2 text 4: "include" from another list in the same window loosens nothing: one rule judged by hand');
select results_eq($$select * from pg_temp.drafted('Section AA.')$$, $$values (94, 'other'::text, '{}'::text)$$,
  'fix2 text 5: "Eligible applicants are organizations that:" drafts one rule judged by hand');

-- ---------------------------------------------------------------- cases A to D of fr7-round5-review.md

select results_eq($$select * from pg_temp.drafted('Section AH.')$$, $$values (121, 'other'::text, '{}'::text)$$,
  'case A: "Applicants must: • Be a private institution ... • Have 501(c)(3) status" drafts one rule judged by hand, never {12, 20}');
select results_eq($$select * from pg_temp.drafted('Section AI.')$$, $$values (123, 'other'::text, '{}'::text)$$,
  'case A: "needs to: • Be a for-profit organization • Qualify as a small business" drafts one rule judged by hand, never {22, 23}');
select results_eq($$select * from pg_temp.drafted('Section AJ.')$$, $$values (125, 'other'::text, '{}'::text)$$,
  'case B: "Nonprofit organizations that serve rural counties" in a list: one rule judged by hand, never {00, 12}');
select results_eq($$select * from pg_temp.drafted('Section AK.')$$, $$values (127, 'other'::text, '{}'::text)$$,
  'case B: "Nonprofits with at least three years of experience" in a list: one rule judged by hand, never {01, 12}');
select results_eq($$select * from pg_temp.drafted('Section AL.')$$, $$values (129, 'other'::text, '{}'::text)$$,
  'case C: two lists joined by a sentence ("Each lead applicant applies together with one of") draft one rule judged by hand that quotes it, never {00, 07, 12, 20}');
select results_eq($$select * from pg_temp.drafted('Section AM.')$$, $$values (133, 'other'::text, '{}'::text)$$,
  'case D: a definition that is itself the rule ("Eligible applicant means a nonprofit ... that serves ...") is judged by hand');
select results_eq($$select * from pg_temp.drafted('Section AN.')$$, $$values (134, 'other'::text, '{}'::text)$$,
  'one sentence coded as two types that also sets a condition ("... that serve rural counties") drafts one rule judged by hand, never {12, 20}');
select results_eq($$select * from pg_temp.drafted('Section AS.')$$, $$values (144, 'other'::text, '{}'::text)$$,
  'a condition after the last entry''s quote, in its sentence ("provided they ..."): one rule judged by hand, never {00, 01}');

-- ---------------------------------------------------------------- fr7-round7-review.md's eight Important findings (its text numbers)

select results_eq($$select * from pg_temp.drafted('Section PL.')$$, $$values (200, 'other'::text, '{}'::text)$$,
  '"Eligible applicants: • States • Counties • Cities" drafts one rule judged by hand: only grants.gov''s own codes give an any-of rule');
select results_eq($$select * from pg_temp.drafted('Section T1.')$$, $$values (203, 'other'::text, '{}'::text)$$,
  'finding 1: types narrower than their codes (tribal colleges) draft one rule judged by hand, never {06, 07}');
select results_eq($$select * from pg_temp.drafted('Section T6.')$$, $$values (205, 'other'::text, '{}'::text)$$,
  'finding 2: a place in type-name words (of the Commonwealth): one rule judged by hand, never {02, 12}');
select results_eq($$select * from pg_temp.drafted('Section T9.')$$, $$values (207, 'other'::text, '{}'::text)$$,
  'finding 3: "must be: • A nonprofit organization; and • A private institution ...": one rule judged by hand, never {12, 20}');
select results_eq($$select * from pg_temp.drafted('Section T11.')$$, $$values (209, 'other'::text, '{}'::text)$$,
  'finding 4: a place in the lead-in: one rule judged by hand, never {01, 12}');
select results_eq($$select * from pg_temp.drafted('Section T13.')$$, $$values (211, 'other'::text, '{}'::text)$$,
  'finding 5: a sentence of types and a list of subapplicants: one rule judged by hand that quotes both, never {00, 05, 12}');
select results_eq($$select * from pg_temp.drafted('Section T15.')$$, $$values (214, 'other'::text, '{}'::text)$$,
  'finding 6: two types of one quote whose sentence goes on ("that have operated ..."): one rule judged by hand, never {12, 23}');
select results_eq($$select * from pg_temp.drafted('Section T16.')$$, $$values (216, 'other'::text, '{}'::text)$$,
  'finding 7: "; provided, however, ..." after the last entry: one rule judged by hand, never {00, 12}');
select results_eq($$select * from pg_temp.drafted('Section T17.')$$, $$values (218, 'other'::text, '{}'::text)$$,
  'finding 7: a condition on the last entry''s wrapped line: one rule judged by hand, never {00, 12}');
select results_eq($$select * from pg_temp.drafted('Section T18.')$$, $$values (220, 'other'::text, '{}'::text), (222, 'location', '{"states": ["OH"]}')$$,
  'finding 7: a condition past the next statement: one rule judged by hand, never {00, 12}, and the place stays its own rule');
select results_eq($$select * from pg_temp.drafted('Section T19.')$$, $$values (223, 'other'::text, '{}'::text)$$,
  'finding 8: a bare definition that is itself the rule drafts one rule judged by hand, never none');
select results_eq($$select * from pg_temp.drafted('Section T10.')$$, $$values (230, 'other'::text, '{}'::text)$$,
  'finding 3: "must be: (1) ...; and (2) ...": one rule judged by hand, never {22, 23}');
select results_eq($$select * from pg_temp.drafted('Section T12.')$$, $$values (232, 'other'::text, '{}'::text)$$,
  'finding 4: "must partner with:": one rule judged by hand, never {05, 12}');
select results_eq($$select * from pg_temp.drafted('Section OC.')$$, $$values (234, 'other'::text, '{}'::text)$$,
  'a type with code 25 in a list: one rule judged by hand');
select results_eq($$select * from pg_temp.drafted('Section W3.')$$, $$values (244, 'other'::text, '{}'::text)$$,
  'a list over three windows: one rule judged by hand');

-- ---------------------------------------------------------------- what staff judge: the lead-in's sentence through the last entry's (round 9, Minors 1, 2, 5, 8)

select results_eq($$select i.position, q.requirement_text from grant_requirements q join grant_profile_items i on i.id = q.profile_item_id
                    where q.origin = 'document_extract' and i.position in (11, 30, 37, 40, 129, 134, 144, 207, 209, 211, 214, 216, 218, 220, 223, 230, 232, 239, 242, 244)
                    order by i.position$$,
  $$values (11, 'State governments and county governments.'),
           (30, 'The program has a long history of support for local services. ' || chr(61623) || ' Cities. ' || chr(61623) || ' Counties.'),
           (37, E'Eligible applicants\nThe States\nThe counties\nThe cities'),
           (40, 'Eligible applicants are listed below. Other tribal organizations. • Public and State controlled institutions of higher education. • Nonprofits having a 501(c)(3) status with the IRS.'),
           (129, 'Lead applicants: • State agencies • Indian tribes. Each lead applicant applies together with one of • Nonprofits having a 501(c)(3) status with the IRS • Private colleges and universities'),
           (134, 'Eligible applicants are nonprofits and universities that serve rural counties of the South.'),
           (144, 'Eligible applicants: • States • Counties, provided they have adopted a plan'),
           (207, 'To be eligible, an applicant must be: • A nonprofit organization; and • A private institution of higher education.'),
           (209, 'Entities located in the Appalachian Region may apply: • Counties • Nonprofit organizations'),
           (211, 'Applicants are State governments. Subapplicants are • Nonprofit organizations • School districts'),
           (214, 'Nonprofit organizations and small businesses that have operated in the county for two years may apply'),
           (216, 'Eligible applicants: • State governments; • Nonprofit organizations; provided, however, that the organization has operated for three years'),
           (218, E'Eligible applicants:\n• State governments\n• Nonprofit organizations\nthat serve rural counties'),
           (220, 'Eligible applicants: • State governments • Nonprofit organizations located in Ohio that serve rural counties'),
           (223, 'Eligible entity means a State or an Indian tribe.'),
           (230, 'An applicant must be: (1) a for-profit organization; and (2) a small business.'),
           (232, 'The applicant must partner with: • A school district • A nonprofit organization'),
           (239, 'Only rural nonprofits, tribes and small businesses of the delta that have a plan may apply'),
           (242, E'Eligible applicants: • State governments of the delta • Nonprofit organizations of the delta with budgets under 2.5 million dollars\n (and a plan)'),
           (244, 'Eligible applicants • States of the cape. Counties of the cape. Cities of the cape. Tribes of the cape.')$$,
  'a grouped rule quotes from its lead-in''s sentence (never the sentence before one quote''s) through its last entry''s, or its statements'' own words when no two windows hold them');
select is((select left(q.requirement_text, 130) from grant_requirements q where q.profile_item_id = pg_temp.item(80)),
  'Organization types are consistent with definitions at CERCLA § 104(k)(1) and 2 CFR § 200.1: • General Purpose Unit of Local Govern', 'a full stop inside a number does not cut the lead-in (V)');
select is((select char_length(q.requirement_text) - char_length('Harbors of the sound • Marinas of the sound') between 290 and 300 from grant_requirements q where q.profile_item_id = pg_temp.item(253)), true,
  'a lead-in is at most its last 300 characters');
select results_eq($$select * from pg_temp.drafted('Section WD.')$$,
  $$values (248, 'applicant_type'::text, '{"codes": ["02"]}'::text), (250, 'applicant_type', '{"codes": ["02"]}'), (252, 'applicant_type', '{"codes": ["02"]}')$$,
  'a list no two windows hold, whose statements'' words pass 5,000 characters together, keeps each entry''s own rule: no words are cut');
select is((select left(q.requirement_text, 23) || ' ' || char_length(q.requirement_text) from grant_requirements q where q.profile_item_id = pg_temp.item(236)),
  'Nonprofits of the hills 4924', 'a lead-in that would take the quote past 5,000 characters is left out, and the list stays one rule');

-- ---------------------------------------------------------------- removing or adding a statement resets the rule it is behind (round 9)

-- AA approves seven grouped rules and AS's judgement of B's: a list (B), a two-entry list (AJ), two statements of one quote (AN), three (Q3),
-- two lists with a definition between them (DF), and a list staff add to (AL)
set local role authenticated;
select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
select lives_ok($$select public.grant_requirement_decide(pg_temp.rule(p), true, null) from unnest(array[13, 125, 129, 134, 225, 228, 239]) p$$, 'the admin approves seven grouped rules');
select pg_temp.as_user('b0000000-0000-0000-0000-000000000003');
select lives_ok($$select public.grant_judgement_add((select id from public.grant_applications), pg_temp.rule(13), 'met', 'The customer is a nonprofit with its IRS letter.')$$,
  'staff judge the customer against the list');
select lives_ok($$select public.grant_judgement_add((select id from public.grant_applications), pg_temp.rule(129), 'met', 'The customer is a State agency.')$$,
  'and against another list');
select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
select lives_ok($$select public.grant_fact_confirm((select id from public.grant_facts where requirement_id = pg_temp.rule(13)), 'Checked the letter')$$, 'the admin confirms it');
reset role;
set local role authenticated;
select pg_temp.as_user('b0000000-0000-0000-0000-000000000003');
select lives_ok($$select public.grant_profile_item_remove(pg_temp.item(17), 'Partners only, not applicants.')$$, 'staff remove a middle entry of the list');
select is(pg_temp.state(13),
  'pending: The funder research changed. Check this rule again. Staff removed "Nonprofit organization described in section 501(c)(3) of the IRC.": Partners only, not applicants.',
  'the list''s approved rule waits for a person again, though its quote is the same, and says which entry was removed and why');
reset role;
select results_eq($$select f.state from grant_facts f where f.requirement_id in (pg_temp.rule(13), pg_temp.rule(129)) order by f.requirement_id$$,
  $$values ('expired'::text), ('unconfirmed')$$, 'and the judgement recorded on it no longer counts; the one on another rule stands');
select is((select count(*)::int from audit_log where action = 'grant_fact.expire' and object_id = (select id::text from grant_facts where requirement_id = pg_temp.rule(13))), 1,
  'the expired judgement is audited');
set local role authenticated;
select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
select lives_ok($$select public.grant_requirement_decide(pg_temp.rule(13), true, null)$$, 'the admin approves the rule again');
reset role;
select is((select count(*)::int from grant_facts where requirement_id = pg_temp.rule(13) and state <> 'expired'), 0, 'the customer must be judged again: no judgement counts');
set local role authenticated;
select pg_temp.as_user('b0000000-0000-0000-0000-000000000003');
select lives_ok($$select public.grant_profile_item_remove(p, 'Not an applicant.') from unnest(array[pg_temp.item(18), pg_temp.item(125), pg_temp.item(135), pg_temp.item(240), pg_temp.item(227)]) p$$,
  'staff remove a list''s last entry, a list''s first, one of two statements of one quote, one of three, and the definition between two lists');
select lives_ok($$select public.grant_profile_item_add(pg_temp.profile(), jsonb_build_object('part', 'eligibility', 'text', 'Each lead applicant applies together with one of',
    'quote', 'Each lead applicant applies together with one of', 'section_id', (select id from public.grant_knowledge_sections where section_no = 45)))$$,
  'and add a statement inside a list');
select results_eq($$select p, pg_temp.state(p) from unnest(array[13, 125, 129, 134, 225, 228, 239]) p$$,
  $$select v.p, 'pending: The funder research changed. Check this rule again. Staff ' || v.why from (values
      (13, 'removed "Qualified community development entity as defined in section 45D of the IRC.": Not an applicant.'),
      (125, 'removed "State governments of the Northeast": Not an applicant.'),
      (129, 'added "Each lead applicant applies together with one of".'),
      (134, 'removed "Eligible applicants are nonprofits and universities that serve rural counties of the South.": Not an applicant.'),
      (225, 'removed "Town means a place of under 2,500 people.": Not an applicant.'),
      (228, 'removed "Town means a place of under 2,500 people.": Not an applicant.'),
      (239, 'removed "nonprofits, tribes and small businesses of the delta": Not an applicant.')) v (p, why)$$,
  'each approved rule whose statements changed waits for a person again, whichever statement it was');
-- what is left is drafted at the next approval, as before: a rule still drafted in the same words stays one row
select pg_temp.as_user('b0000000-0000-0000-0000-000000000003');
select lives_ok($$select public.grant_profile_review_save(pg_temp.profile(), '{"licence_checked": true}')$$, 'staff save the review again');
select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
select lives_ok($$select public.grant_profile_review_approve(pg_temp.profile())$$, 'and the admin approves the research again');
reset role;
select results_eq($$select i.position, q.kind, q.rule::text, q.review_state from grant_requirements q join grant_profile_items i on i.id = q.profile_item_id
                    where q.origin = 'document_extract' and q.citation_section ~ '^Section (AJ|AN|Q3|DF|AL)\.' order by i.position, q.id$$,
  $$values (125, 'other'::text, '{}'::text, 'pending'::text), (126, 'applicant_type', '{"codes": ["12"]}', 'pending'), (129, 'other', '{}', 'pending'),
           (134, 'other', '{}', 'pending'), (134, 'applicant_type', '{"codes": ["12"]}', 'pending'),
           (225, 'other', '{}', 'pending'), (225, 'other', '{}', 'pending'), (227, 'other', '{}', 'pending'), (228, 'other', '{}', 'pending'), (239, 'other', '{}', 'pending')$$,
  'the next approval drafts what is left (one entry alone its codes, two lists now one), and a rule with the same words is not drafted twice');

-- ---------------------------------------------------------------- the re-created functions

select is((select array_agg(p.proname || ' ' || p.prosecdef || ' ' || array_to_string(p.proconfig, ',') || ' '
                            || coalesce(array_to_string(array(select r from unnest(array['anon', 'authenticated', 'service_role']) r
                                                              where has_function_privilege(r, p.oid, 'execute') order by r), ','), '')
                            order by p.proname)
           from pg_proc p where p.oid in ('private.grant_profile_drafts(bigint, bigint)'::regprocedure, 'private.grant_is_definition(text)'::regprocedure,
                                          'public.grant_profile_item_remove(bigint, text)'::regprocedure, 'public.grant_profile_item_add(bigint, jsonb)'::regprocedure,
                                          'private.grant_drafted_rules_reset(bigint, bigint, text, jsonb, text, text)'::regprocedure,
                                          'private.grant_changed_drafts_reset(bigint, bigint, jsonb, text)'::regprocedure)),
  array['grant_changed_drafts_reset true search_path="" ', 'grant_drafted_rules_reset true search_path="" ', 'grant_is_definition false search_path="" ',
        'grant_profile_drafts false search_path="" ', 'grant_profile_item_add true search_path="" authenticated',
        'grant_profile_item_remove true search_path="" authenticated'],
  'the helpers have an empty search_path and no API role; item_add and item_remove stay security definer, for members only');
select is((select array_agg(v.q order by v.q) from (values
    ('Local government means a county, borough or city.'), ('The term "small business" means a firm with fewer than 500 employees.'),
    ('For purposes of this notice, tribe means a federally recognized tribe.'), ('Eligible entities include government organizations and tribes.'),
    ('Each applicant must show what community support means to them.'), ('Applicants must be small businesses, which means firms with few staff.'),
    ('Qualified community development entity as defined in section 45D of the IRC.'),
    ('Eligibility means the applicant must be a 501(c)(3) organization.'),
    ('Small business shall mean a firm with fewer than 500 employees.')) v (q) where private.grant_is_definition(v.q)),
  array['For purposes of this notice, tribe means a federally recognized tribe.', 'Local government means a county, borough or city.',
        'Small business shall mean a firm with fewer than 500 employees.', 'The term "small business" means a firm with fewer than 500 employees.'],
  'a definition says what a term means; a rule that uses the word "means", says "as defined in", or says must or shall (F9) is not one');

select * from finish();
rollback;
