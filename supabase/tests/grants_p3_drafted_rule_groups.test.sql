begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_drafted_rules.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(68);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- FR-7 (ruling FR-bg; WL2 on EPA-OLEM-OBLR-26-02): a list of who may apply drafts ONE any-of applicant rule, and a definition drafts none.
-- Fixtures (superuser; rolled back): agency A has AA (admin) and AS (staff, assigned to the funding client FA, which has an open application
-- on grant rg-pub). Its NOFO has two sections. Section A lists ten applicant types, one per bullet, each a code of its own, then a location
-- sentence ("Located in OH, PA") and one sentence naming two types (two statements, one quote). Section B starts at character 10,000 of the
-- document and is WL2's list in small: a definition of local government inside the first bullet, entries no code names, an intertribal
-- sentence inside a bullet's note, then the for-profit note and a consortium rule, both must-meet. Fix round 1 (fr7-review.md, ruling FR-bh)
-- adds sections C to I at offsets 20,000 to 80,000 of the same document, one per finding: C a must-meet list (F1), D two lists under
-- headings (F5), E two lists apart (F5) with the Symbol-font bullet U+F0B7 (F11), F one list across two overlapping windows (F2), G a list
-- one type per line (F3), H a sentence of applicant types just before a list (F4), I two definitions, one with a figure (F6). Fix round 2
-- (fr7-fix1-re-review.md, ruling FR-bj) adds sections J to Q at 90,000 to 160,000, the re-review's eight too-loose texts, and R, a lead-in
-- that reads as a list of who may apply. Each section's quotes are its own: one agency's rules are unique by kind, rule and quote, so two
-- sections quoting the same words would draft one rule. Fix round 3 (ruling FR-bk) adds S, WL2's shape: a "may apply" lead-in, then a
-- definition of local government longer than 300 characters (dropped), then bullets of three coded and two uncoded types. Fix round 4
-- (ruling FR-bl) adds T and U, must-meet lead-ins after a positive phrase, and V, WL2's real shape ("may apply" two sentences before the
-- list, then "Organization types are consistent with definitions ...", then a first bullet whose definition is dropped). Fix round 5 (ruling
-- FR-bm) stops reading the lead-in for a mixed list: a list with an entry that is not a coded applicant type drafts ONE rule judged by hand
-- over the whole list, and only a list of coded types alone drafts an any-of codes rule (separate rules when its lead-in says all, each, both
-- or every). It adds W to AA (fr7-fix2-re-review.md's five too-loose texts), AB (a type with no code of its own) and AC (a list too long to
-- quote whole). Fix round 6 (ruling FR-bn; fr7-round5-review.md) counts an applicant type as coded only when its quote is a bare type name,
-- groups a list of coded types only when nothing but bullets, punctuation and "and"/"or" lies between its entries, and drops a definition of
-- applicant types only when what follows "means" is bare type names (S's definition is now kept, and joins the list after it as part of its
-- one rule judged by hand). It adds AD1 to AD6 (a list of coded types under each gate word), AE (a
-- lead-in no window holds), AF (no applicant type), AG (code 99), AH to AK (the review's cases A and B), AL (case C), AM (case D), AN (one
-- sentence coded as two types that also sets a condition) and AO to AZ (the round's own adversarial texts).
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
     'Only these types of organizations may apply: • State governments of the fifty States. • County governments within those States. '
     || '• City or township governments of any size. • Special district governments, such as water districts. '
     || '• Public and Indian housing authorities of any size. • Independent school districts of any kind. '
     || '• Public and State controlled institutions of higher education. • Federally recognized Indian Tribal governments of any size. '
     || '• Tribal organizations other than Federally recognized Tribal governments. • Nonprofits having a 501(c)(3) status with the IRS. '
     || 'Applicants must be located in Ohio or Pennsylvania to apply. Eligible applicants are States and counties of any size.'),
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
     'Lead applicants • State governments of the fifty States. • Federally recognized Indian Tribal governments of any size. '
     || 'Partner organizations • Nonprofits having a 501(c)(3) status with the IRS. • For-profit firms of any size and kind.'),
    (5, 'Section E. Two Lists', 40000,
     chr(61623) || ' Public and Indian housing authorities of any size. ' || chr(61623) || ' Independent school districts of any kind. '
     || repeat('The program has a long history of support for local services. ', 8)
     || chr(61623) || ' City or township governments of any size. ' || chr(61623) || ' County governments within those States.'),
    (8, 'Section G. Plain List', 60000,
     E'Eligible applicants\nState governments of the fifty States.\nCounty governments within those States.\nCity or township governments of any size.'),
    (9, 'Section H. Applicants Below', 70000,
     'Eligible applicants are listed below. Tribal organizations other than Federally recognized Tribal governments may apply. '
     || '• Public and State controlled institutions of higher education. • Nonprofits having a 501(c)(3) status with the IRS.'),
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
     'Only States may apply as lead applicants. Other eligible participants include • County governments of any size in the State '
     || '• City or township governments of any size'),
    (16, 'Section O. Co-applicants', 140000,
     'Lead applicants • State governments of the fifty States • Federally recognized Indian Tribes of any size Co-applicants '
     || '• Nonprofits having a 501(c)(3) status with the IRS • For-profit firms of any size and kind'),
    (17, 'Section P. Terms in Words', 150000,
     'Local government means a county or city of under fifty thousand people. • County governments of any size in the Commonwealth '
     || '• Town or township governments of any size'),
    (18, 'Section Q. Stray Any', 160000,
     'Funds may not be used for any of the activities in Section IV. To be eligible, applicants must meet all of the following: '
     || '• Be a nonprofit organization holding 501(c)(3) status • Serve residents of Appalachian counties in Kentucky'),
    (19, 'Section R. Any of These', 170000,
     'Eligible applicants include any of the following: • Land Clearance Authority or another quasi-governmental entity of a local '
     || 'government. • Federally recognized Indian Tribe other than in Alaska. • Nonprofits having a 501(c)(3) status with the IRS.'),
    (20, 'Section S. Who May Apply Here', 180000,
     'Only these types of organizations may apply for this grant. ' || 'Local government means a county, borough, municipality, city, town, township, parish, local public authority, school district, special district, intrastate district, council of governments, and any other agency or instrumentality of a multi-, regional, or intra-State or local government, as those terms are used in this notice.' || ' • Redevelopment Agency that is '
     || 'chartered or otherwise sanctioned by a State. • Federally recognized Indian Tribal governments of the region. • Nonprofit '
     || 'organizations with tax-exempt status. • Qualified community development entity named by the Treasury. • Independent school '
     || 'districts of the region.'),
    (21, 'Section T. Stray Any Then Must', 190000,
     'Funds may not be used for any of the activities in Section IV. Applicants must: • Be a nonprofit with 501(c)(3) status '
     || '• Serve residents of Appalachian counties in Virginia'),
    (22, 'Section U. Include Then Each', 200000,
     'Eligible applicants include the following. Each applicant must also: • Be a 501(c)(3) organization in good standing '
     || '• Serve Appalachia and its residents'),
    (23, 'Section V. WL2 Real Shape', 210000, 'A. Eligible Applicants Only these types of organizations may apply for a regional assessment grant. Organization types are consistent with definitions at CERCLA § 104(k)(1) and 2 CFR § 200.1: • General Purpose Unit of Local Government. Local government means a county, borough, municipality, city, town, township, parish, local public authority, school district, special district, intrastate district or council of governments of the region. • Port Authority or another quasi-governmental entity of a General Purpose Unit of Local Government. • Federally recognized Indian Tribe of the region other than in Alaska. • Alaska Native Regional Corporation of the region. • Nonprofit organization described in section 501(c)(3) of the Code. • Qualified community development entity of the region.')
,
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
    (29, 'Section AB. A Type With No Code', 270000,
     'Eligible applicants: • States of the Union and their agencies • Counties of the Union and their agencies • Other public bodies '
     || 'the notice names in Section IX'),
    (30, 'Section AC. A Long List', 280000,
     'Eligible applicants include: • Nonprofits having a 501(c)(3) status' || repeat(' of the region', 130)
     || ' • Port authorities' || repeat(' of the valley', 130) || ' • Regional councils' || repeat(' of the basin', 130)),
    (31, 'Section AD1. Gate Word all', 290000,
     'All of the following apply • State governments of region 1 • County governments of region 1'),
    (32, 'Section AD2. Gate Word each', 291000,
     'Each of the following applies • State governments of region 2 • County governments of region 2'),
    (33, 'Section AD3. Gate Word both', 292000,
     'Applicants are both of these kinds • State governments of region 3 • County governments of region 3'),
    (34, 'Section AD4. Gate Word every', 293000,
     'Every one of these applies • State governments of region 4 • County governments of region 4'),
    (35, 'Section AD5. Gate Word criteria', 294000,
     'Applicants meet the following criteria • State governments of region 5 • County governments of region 5'),
    (36, 'Section AD6. Gate Word requirements', 295000,
     'The following requirements apply • State governments of region 6 • County governments of region 6'),
    (39, 'Section AF. No Applicant Type', 310000, 'Eligible applicants: • Port districts of the coast • Levee districts of the coast'),
    (40, 'Section AG. Code 99', 320000, 'Eligible applicants: • Parish governments of the delta • Any other entity of the delta'),
    (41, 'Section AH. Applicants Must', 330000,
     'Applicants must: • Be a private institution of higher education in Ohio • Have 501(c)(3) status in Ohio'),
    (42, 'Section AI. Needs To', 340000, 'To be eligible, an applicant needs to: • Be a for-profit organization • Qualify as a small business'),
    (43, 'Section AJ. A Clause', 350000,
     'Eligible applicants: • State governments of the Northeast • Nonprofit organizations that serve rural counties'),
    (44, 'Section AK. A Condition', 360000,
     'Eligible applicants: • County governments of the Northeast • Nonprofits with at least three years of experience'),
    (45, 'Section AL. A Bridging Sentence', 370000,
     'Lead applicants: • State governments of the Midwest • Federally recognized Indian Tribes of the Midwest. Each lead applicant applies '
     || 'together with one of • Nonprofits having a 501(c)(3) status in the Midwest • Private institutions of higher education in the Midwest'),
    (46, 'Section AM. A Definition That Is The Rule', 380000,
     'Eligible applicant means a nonprofit organization with 501(c)(3) status that serves residents of Appalachian counties.'),
    (47, 'Section AN. One Sentence With A Condition', 390000,
     'Eligible applicants are nonprofits and universities that serve rural counties of the South.'),
    (48, 'Section AO. A Partnership', 400000, 'A partnership applies as one applicant made up of: • State agencies of the Gulf • Nonprofit groups of the Gulf'),
    (49, 'Section AP. As Well As', 410000, 'Eligible applicants: • State governments of the Gulf as well as their agencies • County governments of the Gulf'),
    (50, 'Section AQ. In Partnership With', 420000, 'Eligible applicants: • Nonprofits of the Gulf in partnership with a local government • Tribal governments of the Gulf'),
    (51, 'Section AR. A Footnote', 430000, 'Eligible applicants: • Port cities of the Gulf 1 States must have an approved plan • Port counties of the Gulf'),
    (52, 'Section AS. Provided They', 440000, 'Eligible applicants: • Island States • Island counties, provided they have adopted a plan.'),
    (53, 'Section AT. Other Than', 450000, 'Eligible applicants: • Coastal States • Coastal counties other than those in Alaska'),
    (54, 'Section AU. A Nested List', 460000, 'Eligible applicants: • Governments of the basin: ◦ Basin States ◦ Basin counties • Basin nonprofits'),
    (55, 'Section AV. A Parenthesis', 470000, 'Eligible applicants: • Mountain States • Mountain counties (with populations under 50,000)'),
    (56, 'Section AW. Semicolons And', 480000, 'Eligible applicants: • Prairie States; • Prairie counties; and • Prairie cities'),
    (57, 'Section AX. A Slash Pair', 490000, 'Eligible applicants: • Lead applicant/State agency of the lakes • Partner/nonprofit of the lakes'),
    (58, 'Section AY. A Team', 500000, 'The project team is made up of • Desert States • Desert nonprofits'),
    (59, 'Section AZ. Together With', 510000, 'Eligible applicants: • River States, together with • River nonprofits')
  ) t (n, heading, at, body)
  where i.title = 'RG NOFO';
-- F2: one list in two windows of the document at 50,000; the third entry is in both (the overlap), read in the first
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, i.id, w.n, 'Section F. Applicants', 50000 + w.at, 50000 + w.at + char_length(w.body), encode(sha256(convert_to(w.body, 'UTF8')), 'hex'), w.body
  from grant_knowledge_items i join grant_knowledge_versions v on v.item_id = i.id
  cross join (select 'Eligible applicants • State governments of the fifty States. • County governments within those States. '
                     || '• City or township governments of any size. • Special district governments, such as water districts. '
                     || '• Independent school districts of any kind.' as doc, 'City or township governments of any size.' as e3) d
  cross join lateral (values (6, 0, left(d.doc, strpos(d.doc, d.e3) - 1 + char_length(d.e3))),
                             (7, strpos(d.doc, d.e3) - 1, substr(d.doc, strpos(d.doc, d.e3)))) w (n, at, body)
  where i.title = 'RG NOFO';
-- round 6: a lead-in no window holds. The first window ends with the sentence before the list; the second starts inside that sentence.
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, i.id, w.n, 'Section AE. A Lead No Window Holds', 300000 + w.at, 300000 + w.at + char_length(w.body), encode(sha256(convert_to(w.body, 'UTF8')), 'hex'), w.body
  from grant_knowledge_items i join grant_knowledge_versions v on v.item_id = i.id
  cross join (select 'Tribal colleges of the plains may apply. • Junior colleges of the plains • Senior colleges of the plains' as doc) d
  cross join lateral (values (37, 0, left(d.doc, 40)), (38, 10, substr(d.doc, 11))) w (n, at, body)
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
create function pg_temp.group_rule() returns bigint language sql security definer as $$
  select id from public.grant_requirements where origin = 'document_extract' and kind = 'other' and profile_item_id = pg_temp.item(14) $$;
-- an eligibility statement quoting section p_n at its document offsets (the section's start plus the quote's place in its text)
create function pg_temp.req(p_pos int, p_n int, p_quote text, p_value jsonb) returns jsonb language sql security definer as $$
  select jsonb_build_object('position', p_pos, 'origin', 'extract', 'part', 'eligibility', 'claim_type', 'official_requirement', 'text', left(p_quote, 600),
    'value', p_value, 'section_id', s.id, 'quote', p_quote, 'char_start', s.char_start + strpos(s.text, p_quote) - 1,
    'char_end', s.char_start + strpos(s.text, p_quote) - 1 + char_length(p_quote), 'page', 1, 'occurrences', 1, 'support', 'code')
  from public.grant_knowledge_sections s join public.grant_knowledge_items i on i.id = s.item_id where i.title = 'RG NOFO' and s.section_no = p_n;
$$;
create function pg_temp.codes(variadic p text[]) returns jsonb language sql as $$
  select jsonb_build_object('kind', 'applicant_type', 'rule', jsonb_build_object('codes', to_jsonb(p))) $$;
grant execute on function pg_temp.as_user(text), pg_temp.profile(), pg_temp.item(int), pg_temp.group_rule() to authenticated, service_role;

set local role service_role;
select public.grant_profile_save(jsonb_build_object('opportunity_id', (select id from public.grant_opportunities where source_id = 'rg-pub'),
  'data_origin', 'live', 'sections_read', 2, 'sections_total', 2,
  'source_version_ids', jsonb_build_array((select current_version_id from public.grant_knowledge_items where title = 'RG NOFO')),
  'client_id', (select id from public.clients where name = 'FA'), 'requested_by', 'b0000000-0000-0000-0000-000000000003',
  'items', jsonb_build_array(
    pg_temp.req(0, 1, 'State governments of the fifty States.', pg_temp.codes('00')),
    pg_temp.req(1, 1, 'County governments within those States.', pg_temp.codes('01')),
    pg_temp.req(2, 1, 'City or township governments of any size.', pg_temp.codes('02')),
    pg_temp.req(3, 1, 'Special district governments, such as water districts.', pg_temp.codes('04')),
    pg_temp.req(4, 1, 'Public and Indian housing authorities of any size.', pg_temp.codes('08')),
    pg_temp.req(5, 1, 'Independent school districts of any kind.', pg_temp.codes('05')),
    pg_temp.req(6, 1, 'Public and State controlled institutions of higher education.', pg_temp.codes('06')),
    pg_temp.req(7, 1, 'Federally recognized Indian Tribal governments of any size.', pg_temp.codes('07')),
    pg_temp.req(8, 1, 'Tribal organizations other than Federally recognized Tribal governments.', pg_temp.codes('11')),
    pg_temp.req(9, 1, 'Nonprofits having a 501(c)(3) status with the IRS.', pg_temp.codes('12')),
    pg_temp.req(10, 1, 'Applicants must be located in Ohio or Pennsylvania to apply.', '{"kind": "location", "rule": {"states": ["OH", "PA"]}}'),
    pg_temp.req(11, 1, 'Eligible applicants are States and counties of any size.', pg_temp.codes('00')),
    pg_temp.req(12, 1, 'Eligible applicants are States and counties of any size.', pg_temp.codes('01')),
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
    pg_temp.req(24, 4, 'State governments of the fifty States.', pg_temp.codes('00')),
    pg_temp.req(25, 4, 'Federally recognized Indian Tribal governments of any size.', pg_temp.codes('07')),
    pg_temp.req(26, 4, 'Nonprofits having a 501(c)(3) status with the IRS.', pg_temp.codes('12')),
    pg_temp.req(27, 4, 'For-profit firms of any size and kind.', pg_temp.codes('22', '23')),
    pg_temp.req(28, 5, 'Public and Indian housing authorities of any size.', pg_temp.codes('08')),
    pg_temp.req(29, 5, 'Independent school districts of any kind.', pg_temp.codes('05')),
    pg_temp.req(30, 5, 'City or township governments of any size.', pg_temp.codes('02')),
    pg_temp.req(31, 5, 'County governments within those States.', pg_temp.codes('01')),
    pg_temp.req(32, 6, 'State governments of the fifty States.', pg_temp.codes('00')),
    pg_temp.req(33, 6, 'County governments within those States.', pg_temp.codes('01')),
    pg_temp.req(34, 6, 'City or township governments of any size.', pg_temp.codes('02')),
    pg_temp.req(35, 7, 'Special district governments, such as water districts.', pg_temp.codes('04')),
    pg_temp.req(36, 7, 'Independent school districts of any kind.', pg_temp.codes('05')),
    pg_temp.req(37, 8, 'State governments of the fifty States.', pg_temp.codes('00')),
    pg_temp.req(38, 8, 'County governments within those States.', pg_temp.codes('01')),
    pg_temp.req(39, 8, 'City or township governments of any size.', pg_temp.codes('02')),
    pg_temp.req(40, 9, 'Tribal organizations other than Federally recognized Tribal governments may apply.', pg_temp.codes('11')),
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
    pg_temp.req(56, 15, 'County governments of any size in the State', pg_temp.codes('01')),
    pg_temp.req(57, 15, 'City or township governments of any size', pg_temp.codes('02')),
    pg_temp.req(58, 16, 'State governments of the fifty States', pg_temp.codes('00')),
    pg_temp.req(59, 16, 'Federally recognized Indian Tribes of any size', pg_temp.codes('07')),
    pg_temp.req(60, 16, 'Nonprofits having a 501(c)(3) status with the IRS', pg_temp.codes('12')),
    pg_temp.req(61, 16, 'For-profit firms of any size and kind', pg_temp.codes('22', '23')),
    pg_temp.req(62, 17, 'Local government means a county or city of under fifty thousand people.', '{"kind": "other", "rule": {}}'),
    pg_temp.req(63, 17, 'County governments of any size in the Commonwealth', pg_temp.codes('01')),
    pg_temp.req(64, 17, 'Town or township governments of any size', pg_temp.codes('02')),
    pg_temp.req(65, 18, 'Be a nonprofit organization holding 501(c)(3) status', pg_temp.codes('12')),
    pg_temp.req(66, 18, 'Serve residents of Appalachian counties in Kentucky', '{"kind": "other", "rule": {}}'),
    pg_temp.req(67, 19, 'Land Clearance Authority or another quasi-governmental entity of a local government.', '{"kind": "other", "rule": {}}'),
    pg_temp.req(68, 19, 'Federally recognized Indian Tribe other than in Alaska.', pg_temp.codes('07')),
    pg_temp.req(69, 19, 'Nonprofits having a 501(c)(3) status with the IRS.', pg_temp.codes('12')),
    pg_temp.req(70, 20, 'Local government means a county, borough, municipality, city, town, township, parish, local public authority, school district, special district, intrastate district, council of governments, and any other agency or instrumentality of a multi-, regional, or intra-State or local government, as those terms are used in this notice.', pg_temp.codes('01', '02', '04', '05', '08')),
    pg_temp.req(71, 20, 'Redevelopment Agency that is chartered or otherwise sanctioned by a State.', '{"kind": "other", "rule": {}}'),
    pg_temp.req(72, 20, 'Federally recognized Indian Tribal governments of the region.', pg_temp.codes('07')),
    pg_temp.req(73, 20, 'Nonprofit organizations with tax-exempt status.', pg_temp.codes('12')),
    pg_temp.req(74, 20, 'Qualified community development entity named by the Treasury.', '{"kind": "other", "rule": {}}'),
    pg_temp.req(75, 20, 'Independent school districts of the region.', pg_temp.codes('05')),
    pg_temp.req(76, 21, 'Be a nonprofit with 501(c)(3) status', pg_temp.codes('12')),
    pg_temp.req(77, 21, 'Serve residents of Appalachian counties in Virginia', '{"kind": "other", "rule": {}}'),
    pg_temp.req(78, 22, 'Be a 501(c)(3) organization in good standing', pg_temp.codes('12')),
    pg_temp.req(79, 22, 'Serve Appalachia and its residents', '{"kind": "other", "rule": {}}'),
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
    pg_temp.req(96, 29, 'States of the Union and their agencies', pg_temp.codes('00')),
    pg_temp.req(97, 29, 'Counties of the Union and their agencies', pg_temp.codes('01')),
    pg_temp.req(98, 29, 'Other public bodies the notice names in Section IX', pg_temp.codes('25')),
    pg_temp.req(99, 30, 'Nonprofits having a 501(c)(3) status' || repeat(' of the region', 130), pg_temp.codes('12')),
    pg_temp.req(100, 30, 'Port authorities' || repeat(' of the valley', 130), '{"kind": "other", "rule": {}}'),
    pg_temp.req(101, 30, 'Regional councils' || repeat(' of the basin', 130), '{"kind": "other", "rule": {}}'),
    pg_temp.req(102, 31, 'State governments of region 1', pg_temp.codes('00')),
    pg_temp.req(103, 31, 'County governments of region 1', pg_temp.codes('01')),
    pg_temp.req(104, 32, 'State governments of region 2', pg_temp.codes('00')),
    pg_temp.req(105, 32, 'County governments of region 2', pg_temp.codes('01')),
    pg_temp.req(106, 33, 'State governments of region 3', pg_temp.codes('00')),
    pg_temp.req(107, 33, 'County governments of region 3', pg_temp.codes('01')),
    pg_temp.req(108, 34, 'State governments of region 4', pg_temp.codes('00')),
    pg_temp.req(109, 34, 'County governments of region 4', pg_temp.codes('01')),
    pg_temp.req(110, 35, 'State governments of region 5', pg_temp.codes('00')),
    pg_temp.req(111, 35, 'County governments of region 5', pg_temp.codes('01')),
    pg_temp.req(112, 36, 'State governments of region 6', pg_temp.codes('00')),
    pg_temp.req(113, 36, 'County governments of region 6', pg_temp.codes('01')),
    pg_temp.req(114, 37, 'Tribal colleges of the plains may apply.', pg_temp.codes('11')),
    pg_temp.req(115, 38, 'Junior colleges of the plains', pg_temp.codes('06')),
    pg_temp.req(116, 38, 'Senior colleges of the plains', pg_temp.codes('20')),
    pg_temp.req(117, 39, 'Port districts of the coast', '{"kind": "other", "rule": {}}'),
    pg_temp.req(118, 39, 'Levee districts of the coast', '{"kind": "other", "rule": {}}'),
    pg_temp.req(119, 40, 'Parish governments of the delta', pg_temp.codes('01')),
    pg_temp.req(120, 40, 'Any other entity of the delta', pg_temp.codes('99')),
    pg_temp.req(121, 41, 'Be a private institution of higher education in Ohio', pg_temp.codes('20')),
    pg_temp.req(122, 41, 'Have 501(c)(3) status in Ohio', pg_temp.codes('12')),
    pg_temp.req(123, 42, 'Be a for-profit organization', pg_temp.codes('22')),
    pg_temp.req(124, 42, 'Qualify as a small business', pg_temp.codes('23')),
    pg_temp.req(125, 43, 'State governments of the Northeast', pg_temp.codes('00')),
    pg_temp.req(126, 43, 'Nonprofit organizations that serve rural counties', pg_temp.codes('12')),
    pg_temp.req(127, 44, 'County governments of the Northeast', pg_temp.codes('01')),
    pg_temp.req(128, 44, 'Nonprofits with at least three years of experience', pg_temp.codes('12')),
    pg_temp.req(129, 45, 'State governments of the Midwest', pg_temp.codes('00')),
    pg_temp.req(130, 45, 'Federally recognized Indian Tribes of the Midwest', pg_temp.codes('07')),
    pg_temp.req(131, 45, 'Nonprofits having a 501(c)(3) status in the Midwest', pg_temp.codes('12')),
    pg_temp.req(132, 45, 'Private institutions of higher education in the Midwest', pg_temp.codes('20')),
    pg_temp.req(133, 46, 'Eligible applicant means a nonprofit organization with 501(c)(3) status that serves residents of Appalachian counties.', pg_temp.codes('12')),
    pg_temp.req(134, 47, 'Eligible applicants are nonprofits and universities that serve rural counties of the South.', pg_temp.codes('12')),
    pg_temp.req(135, 47, 'Eligible applicants are nonprofits and universities that serve rural counties of the South.', pg_temp.codes('20')),
    pg_temp.req(136, 48, 'State agencies of the Gulf', pg_temp.codes('00')),
    pg_temp.req(137, 48, 'Nonprofit groups of the Gulf', pg_temp.codes('12')),
    pg_temp.req(138, 49, 'State governments of the Gulf as well as their agencies', pg_temp.codes('00')),
    pg_temp.req(139, 49, 'County governments of the Gulf', pg_temp.codes('01')),
    pg_temp.req(140, 50, 'Nonprofits of the Gulf in partnership with a local government', pg_temp.codes('12')),
    pg_temp.req(141, 50, 'Tribal governments of the Gulf', pg_temp.codes('07')),
    pg_temp.req(142, 51, 'Port cities of the Gulf', pg_temp.codes('02')),
    pg_temp.req(143, 51, 'Port counties of the Gulf', pg_temp.codes('01')),
    pg_temp.req(144, 52, 'Island States', pg_temp.codes('00')),
    pg_temp.req(145, 52, 'Island counties', pg_temp.codes('01')),
    pg_temp.req(146, 53, 'Coastal States', pg_temp.codes('00')),
    pg_temp.req(147, 53, 'Coastal counties other than those in Alaska', pg_temp.codes('01')),
    pg_temp.req(148, 54, 'Governments of the basin', '{"kind": "other", "rule": {}}'),
    pg_temp.req(149, 54, 'Basin States', pg_temp.codes('00')),
    pg_temp.req(150, 54, 'Basin counties', pg_temp.codes('01')),
    pg_temp.req(151, 54, 'Basin nonprofits', pg_temp.codes('12')),
    pg_temp.req(152, 55, 'Mountain States', pg_temp.codes('00')),
    pg_temp.req(153, 55, 'Mountain counties', pg_temp.codes('01')),
    pg_temp.req(154, 56, 'Prairie States', pg_temp.codes('00')),
    pg_temp.req(155, 56, 'Prairie counties', pg_temp.codes('01')),
    pg_temp.req(156, 56, 'Prairie cities', pg_temp.codes('02')),
    pg_temp.req(157, 57, 'Lead applicant/State agency of the lakes', pg_temp.codes('00')),
    pg_temp.req(158, 57, 'Partner/nonprofit of the lakes', pg_temp.codes('12')),
    pg_temp.req(159, 58, 'Desert States', pg_temp.codes('00')),
    pg_temp.req(160, 58, 'Desert nonprofits', pg_temp.codes('12')),
    pg_temp.req(161, 59, 'River States', pg_temp.codes('00')),
    pg_temp.req(162, 59, 'River nonprofits', pg_temp.codes('12')))));
reset role;

set local role authenticated;
select pg_temp.as_user('b0000000-0000-0000-0000-000000000003');
select lives_ok($$select public.grant_profile_review_save(pg_temp.profile(), '{"licence_checked": true}')$$, 'staff save agency A''s review');
select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
select lives_ok($$select public.grant_profile_review_approve(pg_temp.profile())$$, 'an admin of agency A approves the research');
reset role;

-- ---------------------------------------------------------------- one any-of rule per list

select results_eq($$select i.position, q.kind, q.rule::text from grant_requirements q join grant_profile_items i on i.id = q.profile_item_id
                    where q.origin = 'document_extract' and q.citation_section ~ '^Section [AB]\.' order by i.position$$,
  $$values (0, 'applicant_type'::text, '{"codes": ["00", "01", "02", "04", "05", "06", "07", "08", "11", "12"]}'::text),
           (10, 'location', '{"states": ["OH", "PA"]}'),
           (11, 'applicant_type', '{"codes": ["00", "01"]}'),
           (14, 'other', '{}'),
           (19, 'for_profit', '{"for_profit": false}'),
           (20, 'other', '{}')$$,
  'a list of ten applicant types drafts one rule over all ten codes, a sentence naming two types one rule, and "Located in OH, PA" stays one rule; '
  || 'WL2''s list in small, three types no code names and two coded, drafts ONE rule judged by hand and no codes rule beside it (round 5), '
  || 'and the must-meet notes after it stay their own rules');
select is((select count(*)::int from grant_requirements q where q.origin = 'document_extract' and q.requirement_text like 'Local government means a county, borough%' and q.citation_section !~ '^Section S\.'), 0,
  'a definition drafts no rule');
select is((select q.requirement_text from grant_requirements q where q.profile_item_id = pg_temp.item(0)),
  'State governments of the fifty States. • County governments within those States. • City or township governments of any size. '
  || '• Special district governments, such as water districts. • Public and Indian housing authorities of any size. '
  || '• Independent school districts of any kind. • Public and State controlled institutions of higher education. '
  || '• Federally recognized Indian Tribal governments of any size. • Tribal organizations other than Federally recognized Tribal governments. '
  || '• Nonprofits having a 501(c)(3) status with the IRS.',
  'the list''s rule quotes the funder''s words from its first entry to its last');
select is((select q.requirement_text from grant_requirements q where q.id = pg_temp.group_rule()),
  'Land Clearance Authority or another quasi-governmental entity of a local government. • Federally recognized Indian Tribe other than in '
  || 'Alaska. (The exclusion of Tribes from Alaska is statutory. Intertribal Consortia, comprised of eligible Indian Tribes, are eligible for '
  || 'funding.) • Nonprofit organization described in section 501(c)(3) of the IRC. • Qualified community development entity as defined in '
  || 'section 45D of the IRC.',
  'and so does WL2''s, from the section''s own text at the document offsets of a section that does not start at 0');
select is((select count(*)::int from grant_requirements q where q.origin = 'document_extract' and q.review_state = 'pending'
             and q.citation_section ~ '^Section [AB]\. .*, page 1$'), 6, 'each is pending and cited to its section and page');

-- ---------------------------------------------------------------- fix round 1: each direction of the grouping (fr7-review.md F1 to F6, F11)

create function pg_temp.drafted(p_heading text) returns table (pos int, kind text, rule text) language sql security definer as $$
  select i.position, q.kind, q.rule::text from public.grant_requirements q join public.grant_profile_items i on i.id = q.profile_item_id
  where q.origin = 'document_extract' and q.citation_section like p_heading || '%' order by i.position $$;
select results_eq($$select * from pg_temp.drafted('Section C.')$$,
  $$values (21, 'other'::text, '{}'::text)$$,
  'F1 (round 5): a must-meet list of a type and two conditions drafts one rule judged by hand, so no condition is skipped');
select results_eq($$select * from pg_temp.drafted('Section D.')$$,
  $$values (24, 'applicant_type'::text, '{"codes": ["00", "07"]}'::text), (26, 'applicant_type', '{"codes": ["12", "22", "23"]}')$$,
  'F5: a heading naming partners between two lists ends the first, so a for-profit is not a lead applicant');
select results_eq($$select * from pg_temp.drafted('Section E.')$$,
  $$values (28, 'applicant_type'::text, '{"codes": ["05", "08"]}'::text), (30, 'applicant_type', '{"codes": ["01", "02"]}')$$,
  'F5 and F11: more than 400 characters with no statement end a list, and the Symbol-font bullet counts as a bullet');
select results_eq($$select * from pg_temp.drafted('Section F.')$$,
  $$values (32, 'applicant_type'::text, '{"codes": ["00", "01", "02", "04", "05"]}'::text)$$,
  'F2: a list split across two windows of one document drafts one rule');
select results_eq($$select * from pg_temp.drafted('Section G.')$$,
  $$values (37, 'applicant_type'::text, '{"codes": ["00", "01", "02"]}'::text)$$,
  'F3: one type per line, with no bullet, is a list');
select results_eq($$select * from pg_temp.drafted('Section H.')$$,
  $$values (40, 'applicant_type'::text, '{"codes": ["06", "11", "12"]}'::text)$$,
  'F4: a sentence of applicant types just before the list joins it, so neither refuses the other''s types');
select results_eq($$select * from pg_temp.drafted('Section I.')$$,
  $$values (43, 'other'::text, '{}'::text), (44, 'other', '{}')$$,
  'F6 (round 2): a definition that is not of applicant types stays a rule judged by hand, with a figure or without one');
select is((select position(chr(61623) in p.prosrc) from pg_proc p where p.oid = 'private.grant_profile_drafts(bigint, bigint)'::regprocedure), 0,
  'F11: the Symbol-font bullet is written as an escape, not as an invisible character');

-- ---------------------------------------------------------------- fix round 2: the re-review's eight too-loose texts fail safe

select results_eq($$select * from pg_temp.drafted('Section J.')$$,
  $$values (45, 'other'::text, '{}'::text)$$,
  'text 1 (round 5): under "Eligibility Requirements:" the type and the condition draft one rule judged by hand');
select results_eq($$select * from pg_temp.drafted('Section K.')$$,
  $$values (47, 'other'::text, '{}'::text)$$,
  'text 2 (round 5): a sentence of types and the conditions bulleted after it draft one rule judged by hand');
select results_eq($$select * from pg_temp.drafted('Section L.')$$,
  $$values (50, 'applicant_type'::text, '{"codes": ["12"]}'::text), (51, 'other', '{}'), (52, 'other', '{}')$$,
  'text 3: a lead-in quoted inside the first statement is read, so nothing is grouped');
select results_eq($$select * from pg_temp.drafted('Section M.')$$,
  $$values (53, 'other'::text, '{}'::text)$$,
  'text 4 (round 6): "Be a ..." and "Have ..." are not bare type names, so the two draft one rule judged by hand, never {12, 20}');
select results_eq($$select * from pg_temp.drafted('Section N.')$$,
  $$values (55, 'applicant_type'::text, '{"codes": ["00"]}'::text), (56, 'applicant_type', '{"codes": ["01", "02"]}')$$,
  'text 5 (F4): "Only States may apply as lead applicants" stays its own rule, apart from the list after it');
select results_eq($$select * from pg_temp.drafted('Section O.')$$,
  $$values (58, 'applicant_type'::text, '{"codes": ["00", "07"]}'::text), (60, 'applicant_type', '{"codes": ["12", "22", "23"]}')$$,
  'text 6 (F5): a "Co-applicants" heading ends the lead applicants'' list');
select results_eq($$select * from pg_temp.drafted('Section P.')$$,
  $$values (62, 'other'::text, '{}'::text), (63, 'applicant_type', '{"codes": ["01", "02"]}')$$,
  'text 7 (F6): a definition that narrows in words, with no figure, is judged by hand');
select results_eq($$select * from pg_temp.drafted('Section Q.')$$,
  $$values (65, 'other'::text, '{}'::text)$$,
  'text 8 (round 5): a stray "any of" changes nothing: the type and the condition draft one rule judged by hand');
select results_eq($$select * from pg_temp.drafted('Section R.')$$,
  $$values (67, 'other'::text, '{}'::text)$$,
  'round 5: a list with entries no code names drafts one rule judged by hand, whatever its lead-in says, and no codes rule');
select results_eq($$select * from pg_temp.drafted('Section S.')$$,
  $$values (70, 'other'::text, '{}'::text)$$,
  'round 6: a definition of applicant types that says more than type names ("as those terms are used ...") is kept: it joins the list after it, ONE rule judged by hand that quotes the definition too (WL2''s shape)');
select is((select left(q.requirement_text, 40) || ' ... ' || right(q.requirement_text, 43) from grant_requirements q where q.profile_item_id = pg_temp.item(70)),
  'Local government means a county, borough ... Independent school districts of the region.', 'that rule quotes from the definition to the list''s last entry');
select results_eq($$select * from pg_temp.drafted('Section T.')$$,
  $$values (76, 'other'::text, '{}'::text)$$,
  'round 5: under "Applicants must:" the type and the condition draft one rule judged by hand');
select results_eq($$select * from pg_temp.drafted('Section U.')$$,
  $$values (78, 'other'::text, '{}'::text)$$,
  'round 5: under "Each applicant must also:" the type and the condition draft one rule judged by hand');
select results_eq($$select * from pg_temp.drafted('Section V.')$$,
  $$values (81, 'other'::text, '{}'::text)$$,
  'round 5: WL2''s real shape, coded and uncoded types in one list, drafts ONE rule judged by hand');

-- ---------------------------------------------------------------- fix round 5: fr7-fix2-re-review.md's five too-loose texts, and the edges

select results_eq($$select * from pg_temp.drafted('Section W.')$$, $$values (86, 'other'::text, '{}'::text)$$,
  'fix2 text 1: "expected to meet the criteria below; ... may apply" drafts one rule judged by hand, never {12, 25}');
select results_eq($$select * from pg_temp.drafted('Section X.')$$, $$values (88, 'other'::text, '{}'::text)$$,
  'fix2 text 2: a "Who May Apply" heading over "needs to:" drafts one rule judged by hand');
select results_eq($$select * from pg_temp.drafted('Section Y.')$$, $$values (90, 'other'::text, '{}'::text)$$,
  'fix2 text 3: "Eligibility requirements for organizations that may apply:" drafts one rule judged by hand');
select results_eq($$select * from pg_temp.drafted('Section Z.')$$, $$values (92, 'other'::text, '{}'::text)$$,
  'fix2 text 4: "include" from another list in the same window loosens nothing: one rule judged by hand');
select results_eq($$select * from pg_temp.drafted('Section AA.')$$, $$values (94, 'other'::text, '{}'::text)$$,
  'fix2 text 5: "Eligible applicants are organizations that:" drafts one rule judged by hand');
select results_eq($$select * from pg_temp.drafted('Section AB.')$$, $$values (96, 'other'::text, '{}'::text)$$,
  'a type with no code of its own (25) makes the list mixed: one rule judged by hand, so that type is not refused');
select results_eq($$select * from pg_temp.drafted('Section AC.')$$,
  $$values (99, 'applicant_type'::text, '{"codes": ["12"]}'::text), (100, 'other', '{}'), (101, 'other', '{}')$$,
  'a mixed list longer than a rule''s 5,000 characters keeps each entry''s own rule, so no entry is cut from the quote');

-- ---------------------------------------------------------------- fix round 6: fr7-round5-review.md's cases A to D, and its test gaps

select results_eq($$select * from pg_temp.drafted('Section AD')$$,
  $$values (102, 'applicant_type'::text, '{"codes": ["00"]}'::text), (103, 'applicant_type', '{"codes": ["01"]}'),
           (104, 'applicant_type', '{"codes": ["00"]}'), (105, 'applicant_type', '{"codes": ["01"]}'),
           (106, 'applicant_type', '{"codes": ["00"]}'), (107, 'applicant_type', '{"codes": ["01"]}'),
           (108, 'applicant_type', '{"codes": ["00"]}'), (109, 'applicant_type', '{"codes": ["01"]}'),
           (110, 'applicant_type', '{"codes": ["00"]}'), (111, 'applicant_type', '{"codes": ["01"]}'),
           (112, 'applicant_type', '{"codes": ["00"]}'), (113, 'applicant_type', '{"codes": ["01"]}')$$,
  'a list of coded types under all, each, both, every, "following criteria" or "following requirements" keeps each entry''s own rule');
select results_eq($$select * from pg_temp.drafted('Section AE.')$$,
  $$values (114, 'applicant_type'::text, '{"codes": ["11"]}'::text), (115, 'applicant_type', '{"codes": ["06"]}'), (116, 'applicant_type', '{"codes": ["20"]}')$$,
  'a list of coded types whose lead-in no one window holds keeps each entry''s own rule');
select results_eq($$select * from pg_temp.drafted('Section AF.')$$, $$values (117, 'other'::text, '{}'::text), (118, 'other', '{}')$$,
  'a list with no applicant type is not grouped');
select results_eq($$select * from pg_temp.drafted('Section AG.')$$, $$values (119, 'other'::text, '{}'::text)$$,
  'a type coded only 99 makes the list mixed: one rule judged by hand');
select results_eq($$select * from pg_temp.drafted('Section AH.')$$, $$values (121, 'other'::text, '{}'::text)$$,
  'case A: "Applicants must: • Be a private institution ... • Have 501(c)(3) status" drafts one rule judged by hand, never {12, 20}');
select results_eq($$select * from pg_temp.drafted('Section AI.')$$, $$values (123, 'other'::text, '{}'::text)$$,
  'case A: "needs to: • Be a for-profit organization • Qualify as a small business" drafts one rule judged by hand, never {22, 23}');
select results_eq($$select * from pg_temp.drafted('Section AJ.')$$, $$values (125, 'other'::text, '{}'::text)$$,
  'case B: "Nonprofit organizations that serve rural counties" is not a bare type name, so the list drafts one rule judged by hand, never {00, 12}');
select results_eq($$select * from pg_temp.drafted('Section AK.')$$, $$values (127, 'other'::text, '{}'::text)$$,
  'case B: "Nonprofits with at least three years of experience" makes the list one rule judged by hand, never {01, 12}');
select results_eq($$select * from pg_temp.drafted('Section AL.')$$,
  $$values (129, 'applicant_type'::text, '{"codes": ["00"]}'::text), (130, 'applicant_type', '{"codes": ["07"]}'),
           (131, 'applicant_type', '{"codes": ["12"]}'), (132, 'applicant_type', '{"codes": ["20"]}')$$,
  'case C: a sentence between two entries ("Each lead applicant applies together with one of") groups nothing, never {00, 07, 12, 20}');
select results_eq($$select * from pg_temp.drafted('Section AM.')$$, $$values (133, 'other'::text, '{}'::text)$$,
  'case D: a definition that is itself the rule ("Eligible applicant means a nonprofit ... that serves ...") is kept, judged by hand');
select results_eq($$select * from pg_temp.drafted('Section AN.')$$, $$values (134, 'other'::text, '{}'::text)$$,
  'one sentence coded as two types that also sets a condition ("... that serve rural counties") drafts one rule judged by hand, never {12, 20}');
-- round 6's own adversarial texts (task-fr7-report.md, "Fix round 6")
select results_eq($$select * from pg_temp.drafted('Section AO.')$$, $$values (136, 'applicant_type'::text, '{"codes": ["00"]}'::text), (137, 'applicant_type', '{"codes": ["12"]}')$$,
  'a list of coded types under a lead-in that joins them (a partnership made up of) keeps each entry''s own rule, never {00, 12}');
select results_eq($$select * from pg_temp.drafted('Section AP.')$$, $$values (138, 'other'::text, '{}'::text)$$,
  '"as well as" inside an entry is not a bare type name: one rule judged by hand');
select results_eq($$select * from pg_temp.drafted('Section AQ.')$$, $$values (140, 'other'::text, '{}'::text)$$,
  '"in partnership with" inside an entry: one rule judged by hand, never {07, 12}');
select results_eq($$select * from pg_temp.drafted('Section AR.')$$, $$values (142, 'other'::text, '{}'::text)$$,
  'a footnote after an entry, with a condition in it, makes the list one rule judged by hand, never {01, 02}');
select results_eq($$select * from pg_temp.drafted('Section AS.')$$, $$values (144, 'other'::text, '{}'::text)$$,
  'a condition after the last entry''s quote, in its sentence ("provided they ..."), makes the list one rule judged by hand, never {00, 01}');
select is((select q.requirement_text from grant_requirements q where q.profile_item_id = pg_temp.item(144)),
  'Island States • Island counties, provided they have adopted a plan',
  'and that rule quotes the list through the condition after its last entry, so staff judge it with the condition in front of them');
select results_eq($$select * from pg_temp.drafted('Section AT.')$$, $$values (146, 'other'::text, '{}'::text)$$,
  'an exclusion in an entry ("other than those in Alaska") is not a bare type name: one rule judged by hand');
select results_eq($$select * from pg_temp.drafted('Section AU.')$$, $$values (148, 'other'::text, '{}'::text), (149, 'applicant_type', '{"codes": ["00", "01", "12"]}')$$,
  'a nested list: the parent line stays its own rule judged by hand, and the types under it group');
select results_eq($$select * from pg_temp.drafted('Section AV.')$$, $$values (152, 'other'::text, '{}'::text)$$,
  'a parenthesis with a condition after the entry''s quote makes the list one rule judged by hand, never {00, 01}');
select results_eq($$select * from pg_temp.drafted('Section AW.')$$, $$values (154, 'applicant_type'::text, '{"codes": ["00", "01", "02"]}'::text)$$,
  'a semicolon list ending in "and" is one any-of rule');
select results_eq($$select * from pg_temp.drafted('Section AX.')$$, $$values (157, 'other'::text, '{}'::text)$$,
  'a slash pair naming a role (lead, partner) is not a bare type name: one rule judged by hand');
select results_eq($$select * from pg_temp.drafted('Section AY.')$$, $$values (159, 'applicant_type'::text, '{"codes": ["00"]}'::text), (160, 'applicant_type', '{"codes": ["12"]}')$$,
  'a list of coded types under "The project team is made up of" keeps each entry''s own rule');
select results_eq($$select * from pg_temp.drafted('Section AZ.')$$, $$values (161, 'other'::text, '{}'::text)$$,
  'words after an entry that join it to the next ("together with") make the list one rule judged by hand, never {00, 12}');
select is((select array_agg(v.q order by v.q collate "C") from (values
    ('• State governments.'), ('Nonprofits having a 501(c)(3) status with the IRS'), ('Special district governments, such as water districts.'),
    ('a county, borough, municipality, city, town, township or parish.'), ('Be a for-profit organization'), ('Have 501(c)(3) status'),
    ('Qualify as a small business'), ('Nonprofit organizations that serve rural counties'), ('Nonprofits with annual budgets under $1 million'),
    ('Nonprofits having offices in rural counties'), ('Counties located in Ohio'), ('Tribes, which are federally recognized'),
    ('Cities of no more than 50,000 people'), (null),
    ('Tribal organizations other than Federally recognized Tribal governments'), ('For profit organizations other than small businesses'),
    ('Counties other than those in Alaska'), ('States as well as their agencies'), ('Counties, provided they have adopted a plan'),
    ('Nonprofits in partnership with a city'), ('')) v (q) where private.grant_is_bare_type(v.q)),
  array['For profit organizations other than small businesses', 'Nonprofits having a 501(c)(3) status with the IRS',
        'Special district governments, such as water districts.', 'Tribal organizations other than Federally recognized Tribal governments',
        'a county, borough, municipality, city, town, township or parish.', '• State governments.'],
  'a bare type name holds no verb, no clause (that, which, who, with, having) and no condition word; "having a 501(c)(3) status with the IRS" and "other than small businesses" are the codes'' own names');

-- ---------------------------------------------------------------- removing one entry resets the list's rule (as T28a-a I-A)

set local role authenticated;
select pg_temp.as_user('b0000000-0000-0000-0000-000000000002');
select lives_ok($$select public.grant_requirement_decide(pg_temp.group_rule(), true, null)$$, 'the admin approves the list''s rule');
select pg_temp.as_user('b0000000-0000-0000-0000-000000000003');
select lives_ok($$select public.grant_profile_item_remove(pg_temp.item(17), 'This entry is read with the others.')$$,
  'staff remove a middle entry of the list');
reset role;
select is((select review_state from grant_requirements where id = pg_temp.group_rule()), 'approved',
  'removing a middle entry leaves the by-hand rule approved: it still quotes the same words of the document (round 5 review, concern 2; a follow-up)');
set local role authenticated;
select pg_temp.as_user('b0000000-0000-0000-0000-000000000003');
select lives_ok($$select public.grant_profile_item_remove(pg_temp.item(18), 'This entry is read with the others.')$$,
  'staff remove one entry that is not the list''s first (its last: the rule''s quote ends there, so the rule drafted changes; round 5)');
reset role;
select is((select review_state || ' ' || review_note from grant_requirements where id = pg_temp.group_rule()),
  'pending The funder research changed. Check this rule again.', 'the list''s approved rule waits for a person again, with its note');

-- ---------------------------------------------------------------- the re-created functions

select is((select array_agg(p.proname || ' ' || p.prosecdef || ' ' || array_to_string(p.proconfig, ',') || ' '
                            || coalesce(array_to_string(array(select r from unnest(array['anon', 'authenticated', 'service_role']) r
                                                              where has_function_privilege(r, p.oid, 'execute') order by r), ','), '')
                            order by p.proname)
           from pg_proc p where p.oid in ('private.grant_profile_drafts(bigint, bigint)'::regprocedure, 'private.grant_is_definition(text)'::regprocedure, 'private.grant_is_bare_type(text)'::regprocedure,
                                          'public.grant_profile_item_remove(bigint, text)'::regprocedure)),
  array['grant_is_bare_type false search_path="" ', 'grant_is_definition false search_path="" ', 'grant_profile_drafts false search_path="" ',
        'grant_profile_item_remove true search_path="" authenticated'],
  'the helpers have an empty search_path and no API role; item_remove stays security definer, for members only');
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
