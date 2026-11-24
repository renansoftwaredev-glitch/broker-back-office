begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 28b (rulings T19-c, T22 M-3, T20 M-11; spec §6.2, §8): one quote rule for SQL and TypeScript. The shared case table is
-- tests/fixtures/grants/quote-cases.json, copied here by grants_p3_quote_rule.cases.mjs (tests/unit/grants/quote-rule.test.ts checks that
-- the copy equals the JSON and runs the TypeScript matchers on the same rows). private.grant_quote_at gives a case's offset plus one (0: not
-- found), private.grant_ai_quote_in whether it is found, and private.grant_claim_numbers_in a claim case's claim_holds. grant_profile_item_add's
-- use of them is tested in grants_p3_profiles.test.sql.
create temp table quote_cases as select c from jsonb_array_elements($quote_cases$[
  {"name":"start of the text","text":"Applicants must be small businesses located in the United States.","quote":"Applicants must be small businesses","found":true,"offset":0},
  {"name":"end of the text, with its full stop","text":"Applicants must be small businesses located in the United States.","quote":"located in the United States.","found":true,"offset":36},
  {"name":"end of the text, without its full stop","text":"Applicants must be small businesses located in the United States.","quote":"located in the United States","found":true,"offset":36},
  {"name":"punctuation at both edges of the quote","text":"Eligible entities (see Section C.1) may apply for the award.","quote":"(see Section C.1)","found":true,"offset":18},
  {"name":"a quote inside brackets","text":"Eligible entities (see Section C.1) may apply for the award.","quote":"see Section C.1","found":true,"offset":19},
  {"name":"case differs","text":"Applicants must be small businesses located in the United States.","quote":"APPLICANTS MUST BE SMALL BUSINESSES","found":true,"offset":0},
  {"name":"whitespace differs in the quote","text":"Applicants must be small businesses located in the United States.","quote":"Applicants  must\nbe small\tbusinesses","found":true,"offset":0},
  {"name":"whitespace runs in the text","text":"Applicants   must be\n\nsmall businesses in Ohio.","quote":"must be small businesses","found":true,"offset":11},
  {"name":"eligible inside Ineligible","text":"Ineligible applicants include for-profit firms and individuals.","quote":"eligible applicants include for-profit firms","found":false,"offset":null},
  {"name":"a whole-word hit after one inside a word","text":"Ineligible applicants include for-profit firms. Eligible applicants include for-profit firms that are small.","quote":"eligible applicants include for-profit firms","found":true,"offset":48},
  {"name":"500 inside 1,500","text":"Firms with up to 1,500 employees may apply for this award.","quote":"500 employees may apply","found":false,"offset":null},
  {"name":"500 inside 2.500","text":"A total of 2.500 employees may apply each year.","quote":"500 employees may apply","found":false,"offset":null},
  {"name":"500 inside 1,500, then a whole 500","text":"Firms with 1,500 employees may not apply. Firms with 500 employees may apply.","quote":"500 employees may","found":true,"offset":53},
  {"name":"5 inside 50","text":"The narrative may not exceed a maximum of 50 pages in total.","quote":"may not exceed a maximum of 5","found":false,"offset":null},
  {"name":"5 inside 5.5","text":"Budgets may not exceed 5.5 percent of the total award.","quote":"Budgets may not exceed 5","found":false,"offset":null},
  {"name":"$500 inside $500,000","text":"Awards are made for up to $500,000 per project.","quote":"made for up to $500","found":false,"offset":null},
  {"name":"a number before a full stop","text":"The page limit is 5. Each page uses a 12-point font.","quote":"The page limit is 5","found":true,"offset":0},
  {"name":"a number after a comma and a space","text":"In 2025, 500 employees or fewer qualified for the award.","quote":"500 employees or fewer qualified","found":true,"offset":9},
  {"name":"ten inside often","text":"Reviewers often read the budget justification first.","quote":"ten read the budget justification","found":false,"offset":null},
  {"name":"most inside almost","text":"Almost all applicants are small firms in rural areas.","quote":"most all applicants are small firms","found":false,"offset":null},
  {"name":"ten against fifteen","text":"The project narrative may run to fifteen pages in total.","quote":"may run to ten pages in total","found":false,"offset":null},
  {"name":"at most","text":"Budgets may request at most ten percent for indirect costs.","quote":"at most ten percent for indirect costs","found":true,"offset":20},
  {"name":"curly double quotes in the text","text":"The \u201cProgram\u201d funds firms with fewer than 10 staff.","quote":"The \"Program\" funds firms","found":true,"offset":0},
  {"name":"curly single quotes in the quote","text":"The 'Program' funds firms with fewer than 10 staff.","quote":"The \u2018Program\u2019 funds firms","found":true,"offset":0},
  {"name":"a curly apostrophe in the text","text":"Each applicant\u2019s narrative must name its partners.","quote":"Each applicant's narrative must","found":true,"offset":0},
  {"name":"NBSP in the text","text":"Awards are up to\u00a0$50,000 per project.","quote":"up to $50,000 per project","found":true,"offset":11},
  {"name":"NBSP in the quote","text":"Awards are up to $50,000 per project.","quote":"up to\u00a0$50,000 per project","found":true,"offset":11},
  {"name":"&lt; in the quote, < in the text","text":"A score < 5 on any criterion means the application is not funded.","quote":"a score &lt; 5 on any criterion","found":true,"offset":0},
  {"name":"the step's escaped < in the quote","text":"A score < 5 on any criterion means the application is not funded.","quote":"a score \\u003c 5 on any criterion","found":true,"offset":0},
  {"name":"< in both","text":"A score < 5 on any criterion means the application is not funded.","quote":"score < 5 on any criterion","found":true,"offset":2},
  {"name":"a line break in the text","text":"Applications must be submitted through\nGrants.gov by the closing date.","quote":"submitted through Grants.gov","found":true,"offset":21},
  {"name":"a line break in the quote","text":"Applications must be submitted through Grants.gov by the closing date.","quote":"submitted through\r\nGrants.gov by","found":true,"offset":21},
  {"name":"a word hyphenated at a line end is not joined","text":"This is a co-\noperative agreement between the parties.","quote":"cooperative agreement between","found":false,"offset":null},
  {"name":"a soft hyphen in the text","text":"This is a co\u00adoperative agreement between the parties.","quote":"cooperative agreement between","found":true,"offset":10},
  {"name":"a decomposed letter in the text","text":"Each e\u0301cole may apply for the grant.","quote":"\u00e9cole may apply","found":true,"offset":5},
  {"name":"a letter outside ASCII is a letter","text":"Les \u00e9coles publiques peuvent demander une subvention.","quote":"coles publiques peuvent","found":false,"offset":null},
  {"name":"found twice: the first","text":"Each applicant must register first. Each applicant must register first.","quote":"each applicant must register first","found":true,"offset":0},
  {"name":"not in the text","text":"Applications are due on March 1, 2027.","quote":"Applications are due on April 1","found":false,"offset":null},
  {"name":"a blank quote","text":"Applications are due on March 1, 2027.","quote":"   ","found":false,"offset":null},
  {"name":"a quote longer than the text","text":"Apply by March 1.","quote":"Apply by March 1 at the latest","found":false,"offset":null},
  {"name":"five inside twenty-five","text":"The narrative may run to twenty-five pages in total.","quote":"five pages in total","found":false,"offset":null},
  {"name":"twenty cut from twenty-five","text":"The narrative may run to twenty-five pages in total.","quote":"The narrative may run to twenty","found":false,"offset":null},
  {"name":"twenty-five whole","text":"The narrative may run to twenty-five pages in total.","quote":"may run to twenty-five pages","found":true,"offset":14},
  {"name":"500 inside 1 500","text":"Firms with up to 1 500 employees may apply here.","quote":"500 employees may apply","found":false,"offset":null},
  {"name":"1 500 against 1 500","text":"Firms with up to 1 500 employees may apply here.","quote":"up to 1 500 employees","found":true,"offset":11},
  {"name":"1 cut before 500","text":"Firms with up to 1 500 employees may apply here.","quote":"Firms with up to 1","found":false,"offset":null},
  {"name":"500 inside 1 NBSP 500","text":"Firms with up to 1\u00a0500 employees may apply here.","quote":"500 employees may apply","found":false,"offset":null},
  {"name":"5 500 words whole, as unsep reads it","text":"Section 4 asks for 5 500 words at most.","quote":"asks for 5 500 words","found":true,"offset":10},
  {"name":"500 words cut from 5 500","text":"Section 4 asks for 5 500 words at most.","quote":"500 words at most","found":false,"offset":null},
  {"name":"5 cut before 500 words","text":"Section 4 asks for 5 500 words at most.","quote":"Section 4 asks for 5","found":false,"offset":null},
  {"name":"a year then a number with no comma reads as one number","text":"In 2025 500 employees or fewer qualified for the award.","quote":"500 employees or fewer qualified","found":false,"offset":null},
  {"name":"four digits after a space are no thousands group","text":"Order 2 5000 units at most each year.","quote":"5000 units at most","found":true,"offset":8},
  {"name":"$1,500 inside $1,500.00","text":"Awards of up to $1,500.00 are made each year.","quote":"Awards of up to $1,500","found":false,"offset":null},
  {"name":"hundred pages inside five hundred pages","text":"Applications may not exceed five hundred pages in all.","quote":"hundred pages in all","found":false,"offset":null},
  {"name":"five hundred pages whole","text":"Applications may not exceed five hundred pages in all.","quote":"exceed five hundred pages in all","found":true,"offset":21},
  {"name":"two thousand inside two thousand three hundred","text":"Budgets may reach two thousand three hundred dollars in all.","quote":"Budgets may reach two thousand","found":false,"offset":null},
  {"name":"three hundred cut from two thousand three hundred","text":"Budgets may reach two thousand three hundred dollars in all.","quote":"three hundred dollars in all","found":false,"offset":null},
  {"name":"hundred cut from a hundred","text":"A hundred pages is the limit for the narrative.","quote":"hundred pages is the limit","found":false,"offset":null},
  {"name":"fifty cut from one hundred and fifty","text":"Up to one hundred and fifty firms may take part this year.","quote":"fifty firms may take part","found":false,"offset":null},
  {"name":"one hundred cut before and fifty","text":"Up to one hundred and fifty firms may take part this year.","quote":"Up to one hundred","found":false,"offset":null},
  {"name":"and fifty cut after one hundred","text":"Up to one hundred and fifty firms may take part this year.","quote":"and fifty firms may take part","found":false,"offset":null},
  {"name":"one and five are two numbers: five alone","text":"Each firm may send between one and five letters of support.","quote":"five letters of support","found":true,"offset":35},
  {"name":"one and five are two numbers: one alone","text":"Each firm may send between one and five letters of support.","quote":"may send between one","found":true,"offset":10},
  {"name":"at most five: five alone","text":"Budgets may request at most five pages of notes.","quote":"five pages of notes","found":true,"offset":28},
  {"name":"hundred on its own is found","text":"Each of the hundred firms files a report every year.","quote":"hundred firms files a report","found":true,"offset":12},
  {"name":"claim: ten against fifteen","text":"The project narrative may run to fifteen pages, and the budget justification to ten pages at most.","quote":"The project narrative may run to fifteen pages","claim":"The narrative is limited to ten pages.","found":true,"offset":0,"claim_holds":false},
  {"name":"claim: fifteen, as the quote says","text":"The project narrative may run to fifteen pages, and the budget justification to ten pages at most.","quote":"The project narrative may run to fifteen pages","claim":"The narrative is limited to fifteen pages.","found":true,"offset":0,"claim_holds":true},
  {"name":"claim: ten, in a quote that also says at most","text":"The project narrative may run to fifteen pages, and the budget justification to ten pages at most.","quote":"the budget justification to ten pages at most","claim":"The budget justification is limited to ten pages.","found":true,"offset":52,"claim_holds":true},
  {"name":"claim: at most, written in the quote","text":"The project narrative may run to fifteen pages, and the budget justification to ten pages at most.","quote":"the budget justification to ten pages at most","claim":"The budget justification runs to ten pages at most.","found":true,"offset":52,"claim_holds":true},
  {"name":"claim: at most, not in the quote","text":"The project narrative may run to fifteen pages, and the budget justification to ten pages at most.","quote":"The project narrative may run to fifteen pages","claim":"The narrative runs to at most fifteen pages.","found":true,"offset":0,"claim_holds":false},
  {"name":"claim: a digit is not its word","text":"The project narrative may run to fifteen pages, and the budget justification to ten pages at most.","quote":"the budget justification to ten pages at most","claim":"The budget justification is limited to 10 pages.","found":true,"offset":52,"claim_holds":false},
  {"name":"claim: often holds no number word","text":"The project narrative may run to fifteen pages, and the budget justification to ten pages at most.","quote":"the budget justification to ten pages at most","claim":"Budget justifications are often short.","found":true,"offset":52,"claim_holds":true},
  {"name":"claim: a number word in capitals","text":"The project narrative may run to fifteen pages, and the budget justification to ten pages at most.","quote":"the budget justification to ten pages at most","claim":"The budget justification is limited to Ten pages.","found":true,"offset":52,"claim_holds":true},
  {"name":"claim: $500,000 against $50,000","text":"Awards are made for up to $50,000 per project.","quote":"Awards are made for up to $50,000 per project","claim":"Awards reach $500,000.","found":true,"offset":0,"claim_holds":false},
  {"name":"claim: thousands separators read away","text":"Awards are made for up to $50,000 per project.","quote":"Awards are made for up to $50,000 per project","claim":"Awards reach 50 000 dollars.","found":true,"offset":0,"claim_holds":true},
  {"name":"claim: five against twenty-five","text":"The narrative may run to twenty-five pages in total.","quote":"The narrative may run to twenty-five pages","claim":"The narrative may run to five pages.","found":true,"offset":0,"claim_holds":false},
  {"name":"claim: twenty-five against twenty-five","text":"The narrative may run to twenty-five pages in total.","quote":"The narrative may run to twenty-five pages","claim":"The narrative may run to twenty-five pages.","found":true,"offset":0,"claim_holds":true},
  {"name":"claim: twenty against twenty-five","text":"The narrative may run to twenty-five pages in total.","quote":"The narrative may run to twenty-five pages","claim":"The narrative may run to twenty pages.","found":true,"offset":0,"claim_holds":false},
  {"name":"claim: a hundred against five hundred","text":"Applications may not exceed five hundred pages in all.","quote":"Applications may not exceed five hundred pages","claim":"Applications may not exceed a hundred pages.","found":true,"offset":0,"claim_holds":false},
  {"name":"claim: five hundred against five hundred","text":"Applications may not exceed five hundred pages in all.","quote":"Applications may not exceed five hundred pages","claim":"Applications may not exceed five hundred pages.","found":true,"offset":0,"claim_holds":true},
  {"name":"claim: two thousand against two thousand three hundred","text":"Budgets may reach two thousand three hundred dollars in all.","quote":"Budgets may reach two thousand three hundred dollars","claim":"Budgets may reach two thousand dollars.","found":true,"offset":0,"claim_holds":false},
  {"name":"claim: two thousand three hundred against itself","text":"Budgets may reach two thousand three hundred dollars in all.","quote":"Budgets may reach two thousand three hundred dollars","claim":"Budgets may reach two thousand three hundred dollars.","found":true,"offset":0,"claim_holds":true},
  {"name":"claim: one hundred and fifty against itself","text":"Up to one hundred and fifty firms may take part this year.","quote":"Up to one hundred and fifty firms may take part","claim":"Up to one hundred and fifty firms may take part.","found":true,"offset":0,"claim_holds":true},
  {"name":"claim: fifty against one hundred and fifty","text":"Up to one hundred and fifty firms may take part this year.","quote":"Up to one hundred and fifty firms may take part","claim":"Up to fifty firms may take part.","found":true,"offset":0,"claim_holds":false},
  {"name":"claim: one hundred against one hundred and fifty","text":"Up to one hundred and fifty firms may take part this year.","quote":"Up to one hundred and fifty firms may take part","claim":"Up to one hundred firms may take part.","found":true,"offset":0,"claim_holds":false},
  {"name":"claim: hundred on its own against itself","text":"Each of the hundred firms files a report every year.","quote":"Each of the hundred firms files a report","claim":"Each of the hundred firms files a report.","found":true,"offset":0,"claim_holds":true},
  {"name":"claim: a hundred against hundred on its own","text":"Each of the hundred firms files a report every year.","quote":"Each of the hundred firms files a report","claim":"Each of a hundred firms files a report.","found":true,"offset":0,"claim_holds":false},
  {"name":"claim: one hundred against a hundred (never converted)","text":"A hundred pages is the limit for the narrative.","quote":"A hundred pages is the limit","claim":"The limit is one hundred pages.","found":true,"offset":0,"claim_holds":false},
  {"name":"claim: a hundred against a hundred","text":"A hundred pages is the limit for the narrative.","quote":"A hundred pages is the limit","claim":"The limit is a hundred pages.","found":true,"offset":0,"claim_holds":true},
  {"name":"claim: and joins no run but after a scale word (between one and five)","text":"Each firm may send between one and five letters of support.","quote":"may send between one and five letters of support","claim":"A firm may send five letters of support.","found":true,"offset":10,"claim_holds":true}
]$quote_cases$::jsonb) c;

select cmp_ok((select count(*)::int from quote_cases), '>=', 25, 'the shared case table has at least 25 cases');
select is((select count(*)::int from quote_cases where c ? 'claim'), 25, 'twenty-five of them are claim cases');

select is((select string_agg((c ->> 'name') || ' gave ' || private.grant_quote_at(c ->> 'text', c ->> 'quote'), '; ') from quote_cases
           where private.grant_quote_at(c ->> 'text', c ->> 'quote') is distinct from coalesce((c ->> 'offset')::int + 1, 0)),
  null, 'private.grant_quote_at gives every case its offset plus one, and 0 for a quote not found');
select is((select string_agg(c ->> 'name', '; ') from quote_cases
           where private.grant_ai_quote_in(c ->> 'text', c ->> 'quote') is distinct from (c ->> 'found')::boolean),
  null, 'private.grant_ai_quote_in finds exactly the cases that are found');
select is((select string_agg(c ->> 'name', '; ') from quote_cases
           where c ? 'claim' and private.grant_claim_numbers_in(c ->> 'claim', c ->> 'quote') is distinct from (c ->> 'claim_holds')::boolean),
  null, 'private.grant_claim_numbers_in gives every claim case its claim_holds');

-- a null text or quote is no match (the helpers are strict), and an empty text holds nothing
select is(array[private.grant_quote_at(null, 'a quote'), private.grant_quote_at('a text', null)], array[null, null]::int[], 'a null text or quote gives null');
select is(private.grant_quote_at('', 'a quote of words'), 0, 'an empty text holds no quote');

-- the helpers are SQL-only: no role calls them, and each runs with search_path ''
select is((select array_agg(p.proname::text order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private' and p.proname in ('grant_straighten', 'grant_quote_clean', 'grant_quote_at', 'grant_ai_quote_in', 'grant_numbers_of',
                                                         'grant_claim_numbers_in', 'grant_number_words', 'grant_number_cardinals', 'grant_number_scales')
             and p.proconfig = array['search_path=""'] and not p.prosecdef and p.provolatile = 'i'),
  array['grant_ai_quote_in', 'grant_claim_numbers_in', 'grant_number_cardinals', 'grant_number_scales', 'grant_number_words', 'grant_numbers_of',
        'grant_quote_at', 'grant_quote_clean', 'grant_straighten'],
  'the nine helpers are immutable, security invoker and set search_path to empty');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace, unnest(array['anon', 'authenticated', 'service_role']) r (role)
           where n.nspname = 'private' and p.proname in ('grant_straighten', 'grant_quote_clean', 'grant_quote_at', 'grant_ai_quote_in', 'grant_numbers_of',
                                                         'grant_claim_numbers_in', 'grant_number_words', 'grant_number_cardinals', 'grant_number_scales')
             and has_function_privilege(r.role, p.oid, 'execute')),
  0, 'neither anonymous, members nor the service role may call them');

-- grant_profile_item_add, re-created: a member-called writer, security definer, search_path '', members only
select is((select array[p.prosecdef::text, array_to_string(p.proconfig, ',')] from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'grant_profile_item_add'),
  array['true', 'search_path=""'], 'grant_profile_item_add is security definer with search_path empty');
select is(array[has_function_privilege('authenticated', 'public.grant_profile_item_add(bigint, jsonb)', 'execute'),
                has_function_privilege('anon', 'public.grant_profile_item_add(bigint, jsonb)', 'execute'),
                has_function_privilege('service_role', 'public.grant_profile_item_add(bigint, jsonb)', 'execute')],
  array[true, false, false], 'members call grant_profile_item_add; anonymous and the service role do not');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'grant_profile_item_add' and pg_get_functiondef(p.oid) like '%strpos%'),
  0, 'grant_profile_item_add takes the matcher''s offset, never its own strpos');

select * from finish();
rollback;
