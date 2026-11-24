-- Grant intelligence Phase 3 FR-7 (rulings FR-bg to FR-bn; task-fr7-brief.md §1, task-fr7-round6-brief.md).
-- Phase 4's WL2 on EPA-OLEM-OBLR-26-02 drafted each entry of the notice's who-may-apply list as its own hard rule (10 of them), and the
-- definition of a local government as a rule too. The engine requires every approved hard rule on its own (eligibility/decide.ts), so
-- approving one entry refused every other type of applicant. A rule that is too loose shows an applicant as Eligible wrongly, so every
-- unclear case fails toward one rule judged by hand or toward separate rules. 20261124000211 is unchanged; each function re-created here
-- carries its full body from its newest migration with only the changes named, its security setting, empty search_path, revokes and grants.
--  * private.grant_is_definition (new): a statement that says what a term means ("Local government means ...").
--  * private.grant_is_bare_type (new): a quote that holds only the words of applicant type names (a closed vocabulary).
--  * private.grant_profile_drafts (as 20261124000107, dropped and created again: it returns item_ids too): a list of bare type names, each
--    with a code of its own, drafts ONE applicant_type rule over every code they name, which the engine already reads as any of them
--    (comparators.ts byCodes); a list with any other entry drafts ONE `other` rule instead, which staff judge by hand once, so no type is
--    refused and no condition is skipped. The rule quotes the funder's words from the list's first entry to its last. The applicant types
--    of one quoted sentence draft one rule too. A definition that only names applicant types drafts no rule; any other definition is an
--    `other` rule judged by hand.
--  * public.grant_profile_item_remove (as 20261124000207): the rule a removed statement drafted is found by the statements behind it
--    (item_ids), so removing an entry of a list resets the list's rule, as removing a statement resets its own rule (ruling T28a-a I-A).

-- ---------------------------------------------------------------- a definition

-- Whether p_quote opens by saying what a term means: an optional "For purposes of ...," and "The term", then up to eight words with no
-- comma or full stop and none of the words a rule's own sentence uses (must, may, which ...), then "means", "shall mean", "is defined as" or
-- "has the meaning". "Located in an area that means ..." or "as defined in section 45D" is not one, and neither is a quote that says must or
-- shall anywhere but in "shall mean" ("Eligibility means the applicant must be ..."). No API role calls it.
create function private.grant_is_definition(p_quote text) returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(p_quote ~* ('^\s*(for (the )?purposes? of [^,]{1,150},\s*)?(the terms?\s+)?'
    || '((?!(must|shall|may|will|would|should|can|cannot|could|not|only|what|which|that|who|whose)\M)[^\s.;:,]+\s+){1,8}'
    || '(means|shall mean|is defined as|are defined as|has the meaning|have the meaning)\M')
    and p_quote !~* '\mmust\M|\mshall\M(?! mean)', false);
$$;
revoke execute on function private.grant_is_definition(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- a bare type name

-- Whether p_quote is only the name of applicant types, so that a code can stand for all it says. It is a closed vocabulary: after the
-- quote's bullet or list mark, every word must be a word of an applicant type name or a joining word (and, or, a, an, the, of, such as;
-- comma, semicolon, slash, full stop and parentheses separate words), and one must be a word of a type name. Any other word makes it not
-- bare: a place ("Counties in Ohio"), an adjective ("Rural counties"), a verb ("Be a nonprofit"), a number, with, within, that. A list
-- entry that is not bare costs staff one decision by hand; one wrongly read as bare would show an applicant as Eligible.
--  * The names grants.gov and APPLICANT_CODES (src/lib/grants/codes.ts) give the codes are read first, as exact phrases: "Nonprofits
--    having [or: that do not have] a 501(c)(3) status with the IRS, other than institutions of higher education" and "Nonprofits with
--    [without] 501(c)(3), other than higher education" (12, 13; the part from "with the IRS" on may be left out), "For profit
--    organizations other than small businesses" (22), "... tribal organizations (other than Federally recognized tribal governments)" and
--    "Other tribal organizations" (11). "other than" and "501(c)(3)" count nowhere else.
--  * Some words count only in their phrase: small business, special district, independent school, housing authority, higher education,
--    State controlled, federally recognized, Native American, Alaska Native, District of Columbia.
--  * tests/unit/grants/codes.test.ts and supabase/tests/grants_p3_drafted_rule_groups.test.sql pin every label of APPLICANT_CODES.
-- No API role calls it.
create function private.grant_is_bare_type(p_quote text) returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(bool_and(w.tok = any(v.joins || v.types)) and bool_or(w.tok = any(v.types)), false)
  from (select array['and', 'or', 'a', 'an', 'the', 'of'] as joins,
               array['state', 'states', 'government', 'governments', 'county', 'counties', 'city', 'cities', 'township', 'townships', 'district',
                     'districts', 'specialdistrict', 'specialdistricts', 'school', 'schools', 'public', 'private', 'highereducation',
                     'statecontrolled', 'federallyrecognized', 'tribal', 'tribe', 'tribes', 'indian', 'nativeamerican', 'alaskanative',
                     'housingauthority', 'housingauthorities', 'nonprofit', 'nonprofits', 'for-profit', 'for-profits', 'smallbusiness',
                     'smallbusinesses', 'individual', 'individuals', 'organization', 'organizations', 'institution', 'institutions', 'us',
                     'territory', 'territories', 'possession', 'possessions', 'dc', 'commonwealth', 'commonwealths', 'borough', 'boroughs',
                     'parish', 'parishes', 'town', 'towns', 'village', 'villages', 'municipality', 'municipalities', 'municipal', 'agency',
                     'agencies', 'college', 'colleges', 'university', 'universities'] as types) v
  cross join lateral (
    -- the quote in lower case without its list mark; then the codes' own names; then the phrases whose words count only together
    select regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
           regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
           regexp_replace(lower(p_quote), '^\W*(([0-9]{1,2}|[a-z]|[ivx]{1,4})[.)]\s+)?', ''),
             'nonprofits\s+(having|that\s+do\s+not\s+have|with|without)\s+(a\s+)?501\(c\)\(3\)(\s+status)?(\s+with\s+the\s+irs)?'
             || '(,?\s+other\s+than\s+(institutions\s+of\s+)?higher\s+education)?', ' nonprofits ', 'g'),
             'for[- ]profits?(\s+organizations)?\s+\(?other\s+than\s+small\s+businesses\)?', ' for-profits ', 'g'),
             'tribal\s+organizations\s+\(?other\s+than\s+federally\s+recognized\s+(indian\s+)?tribal\s+governments\)?', ' tribal organizations ', 'g'),
             '\mother\s+tribal\s+organizations\M', ' tribal organizations ', 'g'),
             '\mnot[- ]for[- ]profit|\mnon[- ]profit', 'nonprofit', 'g'),
             '\mfor profit', 'for-profit', 'g'),
             '\msmall\s+business', 'smallbusiness', 'g'),
             '\mspecial\s+district', 'specialdistrict', 'g'),
             '\mindependent\s+school', 'school', 'g'),
             '\mhousing\s+authorit(y|ies)\M', 'housingauthorit\1', 'g'),
             '\mhigher\s+education\M', 'highereducation', 'g'),
             '\mstate[- ]controlled\M', 'statecontrolled', 'g'),
             '\mfederally[- ]recognized\M', 'federallyrecognized', 'g'),
             '\mnative\s+american\M', 'nativeamerican', 'g'),
             '\malaska\s+native\M', 'alaskanative', 'g'),
             '\mu\.s\.', 'us', 'g') as t) n
  cross join lateral (select regexp_replace(regexp_replace(n.t, '\mdistrict\s+of\s+columbia\M', 'dc', 'g'), '\msuch\s+as\M', ' ', 'g') as t) n2
  cross join lateral regexp_split_to_table(n2.t, '[\s,;/.()]+') w (tok)
  where w.tok <> '';
$$;
revoke execute on function private.grant_is_bare_type(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the drafts, one rule per list

drop function private.grant_profile_drafts(bigint, bigint);

-- The rules p_agency_id's approval of p_profile_id drafts: each eligibility statement the agency kept (its own included; a removed one, and
-- any whose builds_on chain reaches one, left out), an official requirement with its quote. A kind spec §8.3 does not map, or a value that
-- does not fit its kind (private.grant_rule_fits), is `other` with no parameters. As 20261124000106's insert. FR-7:
--  * A definition drafts no rule when it is an applicant_type statement and what follows "means" is a bare type name ("Local government
--    means a county, city or parish"). Any other definition is an `other` rule, judged by hand ("Eligible applicant means a nonprofit that
--    serves ..." is itself the rule). One that is an applicant_type statement is a list entry no code names: in or just before a list it
--    is part of the list's one rule judged by hand (WL2's "Local government means ... (whether or not incorporated ...)" is the content
--    of its list's first entry). A definition of any other kind is never a list entry ("Local government means a county or city of
--    under fifty thousand people", extracted as `other`, narrows the codes beside it).
--  * A list entry is an applicant_type statement, such a definition, or an `other` one that sets no condition of its own (none of must, shall, required, needs,
--    ineligible, only, unless, cannot, not, no, at least, more, fewer or less than, minimum, maximum, limited to, except, excluded,
--    prohibited). A bulleted one follows, in its own window's text, a bullet, a dash, the Symbol-font bullet U+F0B7, "(a)", "1." or
--    "iv)", or a line break.
--  * The statements of one document version (all its windows: offsets are the document's) in order make runs of entries. Any other
--    statement ends a run, and so does what lies between two entries: a colon (a new lead-in), more than 400 characters with no statement,
--    text no one window holds, or a heading word (ineligible, not eligible, excluded, partners, subrecipients, subawards, contractors,
--    co-applicants, subgrantees, collaborating, secondary, fiscal agents).
--  * A run's list is from its first bulleted entry (b0) to its last, all between included (a note inside a bullet), and the applicant_type
--    entries before b0 whose quote says none of only, must, shall, lead, primary or prime (a sentence of types just before the list) and
--    the kept definitions of applicant types before b0, when it has two bulleted entries. No wording of the lead-in can loosen a list:
--      - a list whose entries are all coded (an applicant type whose quote, read with the rest of its sentence, is a bare type name,
--        and which has a code of its own; 25 and 99 only point at the eligibility text) drafts one applicant_type rule over every code it names (any of them). Each entry keeps its own
--        rule instead, as with no list, when the lead-in cannot be read in one window, or says the entries go together (all, each,
--        both, every, following criteria or requirements, partnership, consortium, coalition, team, together, jointly, at least, in
--        addition, additional, also, as well as, comprise, consist, composed, made up, members), or when anything but bullets, list
--        numbers or letters, punctuation, "and" and "or" lies between two entries from b0 on (a sentence there may make two lists of
--        one). The lead-in is the text up to b0, through the quotes of the
--        rows before b0, from the end of the statement before the run (or its window's start), at most 1,000 characters before the run's
--        first entry, with the quote of each dropped definition cut out;
--      - any other list with an applicant type (an `other` entry, a type with no code of its own, "Be a nonprofit", "Nonprofits that
--        serve rural counties", "Counties in Ohio", "Rural counties") drafts ONE `other` rule over the whole list, judged by hand once, and no codes rule beside it (a codes
--        rule would refuse a type the list admits that no code names, or skip the condition). One longer than a rule's 5,000 characters
--        is not grouped: each entry keeps its rule;
--      - a list with no applicant type is not grouped.
--  * A list's rule quotes the document's text from the first entry to the last (across two windows when it must be), and a rule judged
--    by hand through the rest of the last entry's sentence.
--  * Outside a list, applicant_type statements of one quote (one sentence naming several types) draft one rule: over their codes when the
--    quote is a bare type name, else `other` with the quote, judged by hand, so a condition in the sentence is not skipped.
--  * item_id is the first statement in document order; item_ids lists every statement behind the rule. No API role calls it.
create function private.grant_profile_drafts(p_profile_id bigint, p_agency_id bigint)
returns table (item_id bigint, kind text, rule jsonb, quote text, citation_url text, citation_section text, item_ids bigint[])
language sql stable set search_path = ''
as $$
  with e0 as (
    select i.id, s.version_id as doc, i.section_id, i.char_start, i.char_end, i.quote, case when d.fits then i.value ->> 'kind' else 'other' end as kind,
           case when d.fits then i.value -> 'rule' else '{}'::jsonb end as rule, coalesce(k.source_url, o.official_url) as url,
           left(concat_ws(', ', coalesce(nullif(btrim(s.heading), ''), k.title), 'page ' || i.page), 300) as cite, s.text as s_text,
           s.char_start as s_start, s.char_end as s_end, private.grant_is_definition(i.quote) as def
    from public.grant_funder_profiles f
    join public.grant_opportunities o on o.id = f.opportunity_id
    cross join lateral public.grant_profile_visible_items(f.id, p_agency_id) i
    join public.grant_knowledge_sections s on s.id = i.section_id
    join public.grant_knowledge_items k on k.id = s.item_id
    cross join lateral (select private.grant_rule_fits(i.value ->> 'kind', i.value -> 'rule') as fits) d
    where f.id = p_profile_id and i.part = 'eligibility' and i.claim_type = 'official_requirement'
  ), e1 as (
    -- gone: a definition that only names applicant types
    select e0.*, e0.def and e0.kind = 'applicant_type' and private.grant_is_bare_type(regexp_replace(e0.quote,
             '^.*?\m(means|shall mean|is defined as|are defined as|has the meaning|have the meaning)\M', '', 'i')) as gone
    from e0
  ), e as (
    select e0.id, e0.doc, e0.section_id, e0.char_start, e0.char_end, e0.quote, case when e0.def then 'other' else e0.kind end as kind,
           case when e0.def then '{}'::jsonb else e0.rule end as rule, e0.url, e0.cite, e0.s_text, e0.s_start, e0.s_end, e0.def,
           e0.def and e0.kind = 'applicant_type' as tdef -- a kept definition of applicant types
    from e1 e0 where not e0.gone
  ), dd as (
    -- the dropped definitions, cut out of a lead-in
    select e1.doc, e1.char_start, e1.char_end from e1 where e1.gone and e1.char_start is not null
  ), m as (
    select e.*,
      (not e.def or e.tdef) and e.char_start is not null and e.s_text is not null
        and (e.kind = 'applicant_type' or e.tdef or (e.kind = 'other' and e.quote !~* ('\m(must|shall|requires?|required|needs?|ineligible|only|unless|cannot|not|no|least'
             || '|more than|fewer than|less than|minimum|maximum|limited to|except|exclud\w*|prohibit\w*)\M'))) as entry,
      coalesce(right(left(e.s_text, e.char_start - e.s_start), 40)
        ~ '((^|\s)([•●○◦▪▫■□‣⁃∙·➢►▶✓✔❖*–—\uF0B7-]|\(?([0-9]{1,2}|[a-zA-Z]|[ivxIVX]{1,4})[.)])|[\r\n])\s*$', false) as bulleted
    from e
  ), p as (
    select m.*, lag(m.entry) over w as prev_entry, lag(m.char_end) over w as prev_end, lag(m.s_text) over w as prev_text,
           lag(m.s_start) over w as prev_s_start, lag(m.s_end) over w as prev_s_end, lead(m.char_start) over w as next_start
    from m window w as (partition by m.doc order by m.char_start, m.id)
  ), q as (
    -- the text between an entry and the statement before it, from a window that holds all of it (null when none does)
    select p.*, case when p.prev_end is null then null
                     when p.char_start <= p.prev_end then ''
                     when p.s_start <= p.prev_end then substr(p.s_text, p.prev_end - p.s_start + 1, p.char_start - p.prev_end)
                     when p.prev_s_end >= p.char_start then substr(p.prev_text, p.prev_end - p.prev_s_start + 1, p.char_start - p.prev_end) end as gap
    from p
  ), r as (
    select q.*, sum(case when not q.entry or not coalesce(q.prev_entry, false) or q.gap is null or char_length(q.gap) > 400
                           or q.gap ~* ('(:|\m(ineligible|not eligible|excluded|partners?|sub-?recipients?|sub-?awards?|contractors?|co-?applicants?'
                                        || '|sub-?grantees?|collaborat\w*|secondary|fiscal agents?)\M)') then 1 else 0 end)
                over (partition by q.doc order by q.char_start, q.id) as run
    from q
  ), l as (
    select r.*, count(*) filter (where r.bulleted and r.entry) over w as bullets,
           min(r.char_start) filter (where r.bulleted and r.entry) over w as b0, max(r.char_start) filter (where r.bulleted and r.entry) over w as b1,
           first_value(r.char_start) over wo as r0, first_value(r.section_id) over wo as r_section, first_value(r.prev_end) over wo as r_prev_end,
           first_value(r.section_id) over wb as b_section -- b0's window
    from r window w as (partition by r.doc, r.run), wo as (partition by r.doc, r.run order by r.char_start, r.id),
                  wb as (partition by r.doc, r.run order by r.bulleted and r.entry desc, r.char_start, r.id)
  ), t as (
    -- the lead-in, up to b0 through the rows before it, in a window that holds those rows (b0's, else r0's; null when neither does): from
    -- the end of the statement before the run, or the window's start, at most 1,000 characters before r0, with the dropped definitions in
    -- it cut out (each leaves one space).
    select l.*, w.lead
    from l
    left join public.grant_knowledge_sections bs on bs.id = l.b_section
    left join public.grant_knowledge_sections rs on rs.id = l.r_section
    cross join lateral (select case when bs.char_start <= l.r0 then bs.text when rs.char_end >= l.b0 then rs.text end as text,
                               case when bs.char_start <= l.r0 then bs.char_start when rs.char_end >= l.b0 then rs.char_start end as start) win
    cross join lateral (select least(greatest(coalesce(l.r_prev_end, win.start), l.r0 - 1000, win.start), l.r0) as at) f
    cross join lateral (
      select case when win.text is null or l.b0 is null then null
                  else coalesce(string_agg(substr(win.text, s.a - win.start + 1, s.b - s.a), ' ' order by s.a), '') end as lead
      from (select coalesce(lag(x.ce) over (order by x.cs, x.ce), f.at) as a, x.cs as b
            from (select greatest(dd.char_start, f.at) as cs, least(dd.char_end, l.b0) as ce from dd
                  where dd.doc = l.doc and dd.char_end > f.at and dd.char_start < l.b0
                  union all select l.b0, l.b0) x) s
      where s.b > s.a) w
  ), u as (
    -- the entries of the run's list (a row before b0 joins only as a type that restricts nothing or a kept definition of types), and whether each is a coded applicant
    -- type (a bare type name with a code of its own; 25 and 99 only point at the eligibility text). The name is read with the rest of
    -- its sentence when the quote stops short of it (tail): up to a full stop, semicolon, colon, line break or bullet, the next
    -- statement, or 200 characters ("Counties", then ", provided they have adopted a plan").
    select t.*, tl.tail,
      coalesce(t.entry and t.bullets >= 2 and t.char_start <= t.b1
               and (t.char_start >= t.b0 or t.tdef or (t.kind = 'applicant_type' and t.quote !~* '\m(only|must|shall|lead|primary|prime)\M')), false) as listed,
      coalesce(t.kind = 'applicant_type' and jsonb_array_length(t.rule -> 'codes') > 0 and not t.rule -> 'codes' ?| array['25', '99']
               and private.grant_is_bare_type(t.quote || ' ' || tl.tail), false) as coded
    from t
    cross join lateral (select case when t.quote ~ '[.;:]\s*$' then '' else coalesce(rtrim(substring(
        substr(t.s_text, t.char_end - t.s_start + 1, greatest(least(coalesce(t.next_start - t.char_end, 200), 200), 0))
        from '^[^.;:\r\n•●○◦▪▫■□‣⁃∙·➢►▶✓✔❖\uF0B7]*')), '') end as tail) tl
  ), g as (
    -- h: a list with an entry that is not coded, one rule judged by hand, whatever its lead-in says. l: a list of coded types alone, one
    -- any-of rule, unless its lead-in cannot be read or says the entries go together, or more than list marks lies between two of its
    -- entries. Any other statement keeps its own rule (types of one quote, one).
    select u.*, coalesce(
        case when not u.listed then null
             when bool_or(not u.coded) filter (where u.listed) over w then
               case when bool_or(u.kind = 'applicant_type') filter (where u.listed) over w
                         and max(u.char_end + char_length(u.tail)) filter (where u.listed) over w - min(u.char_start) filter (where u.listed) over w <= 5000
                    then 'h' || u.doc || ':' || u.run end
             when u.lead !~* ('\m(all|each|both|every|following criteria|following requirements|partnerships?|consorti\w*|coalitions?|teams?|together'
                                || '|jointly|at least|in addition|additional\w*|also|as well as|comprise\w*|consist\w*|composed|made up|members?)\M')
                  and bool_and(coalesce(u.char_start <= u.b0 or u.gap ~* ('^(\s|[[:punct:]]|[•●○◦▪▫■□‣⁃∙·➢►▶✓✔❖–—\uF0B7]'
                                 || '|\m(and|or|[0-9]{1,2}|[a-z]|[ivx]{1,4})\M)*$'), false)) filter (where u.listed) over w
             then 'l' || u.doc || ':' || u.run end,
        case when u.kind = 'applicant_type' and u.char_start is not null then 'q' || u.section_id || ':' || u.char_start || ':' || u.char_end
             else 'i' || u.id end) as key
    from u window w as (partition by u.doc, u.run)
  ), a as (
    select array_agg(g.id order by g.char_start, g.id) as ids, count(*) as n, bool_or(g.key ~ '^[lh]') as list,
           bool_or(g.key like 'h%' or (g.key like 'q%' and not private.grant_is_bare_type(g.quote))) as hand,
           (array_agg(g.kind order by g.char_start, g.id))[1] as kind, (array_agg(g.rule order by g.char_start, g.id))[1] as rule,
           (array_agg(g.quote order by g.char_start, g.id))[1] as quote, (array_agg(g.url order by g.char_start, g.id))[1] as url,
           (array_agg(g.cite order by g.char_start, g.id))[1] as cite, min(g.char_start) as c0,
           max(g.char_end + case when g.key like 'h%' then char_length(g.tail) else 0 end) as c1, -- a by-hand list is quoted through its tail
           (array_agg(g.s_text order by g.char_start, g.id))[1] as f_text, (array_agg(g.s_start order by g.char_start, g.id))[1] as f_start,
           (array_agg(g.s_end order by g.char_start, g.id))[1] as f_end, (array_agg(g.s_text order by g.char_end desc, g.id))[1] as l_text,
           (array_agg(g.s_start order by g.char_end desc, g.id))[1] as l_start, array_agg(g.quote order by g.char_start, g.id) as quotes,
           array_agg(g.rule) filter (where g.kind = 'applicant_type') as codes_of
    from g group by g.key
  ), x as (
    -- a list's words, from its first window, or its last, or the first up to its end and the last after that
    select a.*, case when not a.list then a.quote
                     else coalesce(nullif(btrim(case when a.c1 <= a.f_end then substr(a.f_text, a.c0 - a.f_start + 1, a.c1 - a.c0)
                                                     when a.l_start <= a.c0 then substr(a.l_text, a.c0 - a.l_start + 1, a.c1 - a.c0)
                                                     when a.l_start <= a.f_end then substr(a.f_text, a.c0 - a.f_start + 1, a.f_end - a.c0)
                                                                                 || substr(a.l_text, a.f_end - a.l_start + 1, a.c1 - a.f_end) end), ''),
                                   array_to_string(a.quotes, ' ')) end as words
    from a
  )
  select x.ids[1],
         case when x.n = 1 then x.kind when x.hand then 'other' else 'applicant_type' end,
         case when x.n = 1 then x.rule when x.hand then '{}'::jsonb
              else jsonb_build_object('codes', (select jsonb_agg(u.c order by u.c) from (
                     select distinct jsonb_array_elements_text(c.r -> 'codes') from unnest(x.codes_of) c (r)) u (c))) end,
         -- shortcut: a list of coded types longer than grant_requirements' 5,000 characters is cut with an ellipsis (its codes hold every
         -- entry; a mixed list that long is never grouped); quote each entry if one ever passes it
         case when x.n = 1 or char_length(x.words) <= 5000 then x.words else left(x.words, 4999) || '…' end,
         x.url, x.cite, (select array_agg(i order by i) from unnest(x.ids) i)
  from x;
$$;
revoke execute on function private.grant_profile_drafts(bigint, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- removing a statement resets the rule it is behind

-- As 20261124000207, and (FR-7) the rule the statement drafted is the one whose item_ids hold it, reset with that rule's own quote (a list's
-- rule quotes the whole list). Its comment in 20261124000111 holds the rest.
create or replace function public.grant_profile_item_remove(p_item_id bigint, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint := private.grant_caller_agency();
  v_item public.grant_profile_items;
  v_prof public.grant_funder_profiles;
  v_kind text;
  v_rule jsonb;
  v_quote text;
begin
  if coalesce(char_length(btrim(p_note)), 0) not between 1 and 1000 then
    raise exception 'A statement is removed with a note saying why.' using errcode = '22023';
  end if;
  select i.* into v_item from public.grant_profile_items i where i.id = p_item_id;
  if not found or (v_item.owner_agency_id is not null and v_item.owner_agency_id <> v_agency) then
    raise exception 'No such funder research.' using errcode = 'P0002';
  end if;
  v_prof := private.grant_profile_reach(v_item.profile_id, v_agency);
  perform private.grant_note_names_check(v_agency, p_note); -- FR-2 L-4: every owner, admin and staff member of the agency reads it
  perform 1 from public.grant_funder_profiles f where f.id = v_prof.id for update; -- one change at a time, and none during an approval
  -- the rule the statement is behind, read before it is hidden (none for a statement that drafts no rule, or one removed already)
  select d.kind, d.rule, d.quote into v_kind, v_rule, v_quote from private.grant_profile_drafts(v_prof.id, v_agency) d where v_item.id = any(d.item_ids);

  insert into public.grant_profile_reviews as r (owner_agency_id, profile_id, inputs_hash, removed_item_ids, removed_notes, changed_at)
  values (v_agency, v_prof.id, v_prof.inputs_hash, array[v_item.id], jsonb_build_object(v_item.id::text, btrim(p_note)), clock_timestamp())
  on conflict (owner_agency_id, profile_id) do update
    set removed_item_ids = array(select distinct x from unnest(r.removed_item_ids || excluded.removed_item_ids) x order by x),
        removed_notes = r.removed_notes || excluded.removed_notes, approved_by = null, approved_at = null, changed_at = excluded.changed_at;
  perform private.audit(v_agency, null, 'grant_profile_item.remove', 'grant_profile_item', v_item.id::text, null,
    jsonb_build_object('profile_id', v_prof.id, 'part', v_item.part, 'origin', v_item.origin, 'note', btrim(p_note)), (select auth.uid()));
  if v_kind is not null then
    perform private.grant_drafted_rules_reset(v_prof.id, v_agency, v_kind, v_rule, v_quote);
  end if;
end;
$$;
revoke execute on function public.grant_profile_item_remove(bigint, text) from public, anon, service_role;
grant execute on function public.grant_profile_item_remove(bigint, text) to authenticated;
