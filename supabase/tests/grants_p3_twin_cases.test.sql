begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 42a fix round 1 (task-42a-review.md M-2, M-6): two twins answer one shared case table each. The tables are
-- tests/fixtures/grants/twin-cases.json, copied here by grants_p3_twin_cases.cases.mjs (tests/unit/grants/twin-cases.test.ts checks that each
-- copy equals the JSON and runs the TypeScript side on the same rows).
--  * names: private.grant_names_customer, the guard grant_profile_item_add raises GR053 on, against namesCustomer. How the guard gathers the
--    agency's customers (company names, confirmed legal names) is tested in grants_p3_profiles.test.sql.
--  * dates: private.grant_dates_of and private.grant_without_dates (both read private.grant_date_matches), against datesIn and withoutDates.
--    Task 42c (N-1 of the Task 42a re-review): a date inside another date's words is taken out longest first.
--  * patterns (Task 42c, Gate 3C M-2, eval gap 4): private.grant_pattern_value over pattern_numbers (what grant_award_pattern_numbers returns),
--    against patternValue. private.grant_claim_valid holds a code pattern to it (grants_p3_gate_fix_three.test.sql).
create temp table name_cases as select c from jsonb_array_elements($name_cases$[
  {"name":"a customer's legal name its quote does not write","text":"Harbor Mills Cooperative can apply.","quote":"Firms with up to 1,500 employees may apply for this program.","quote_found":true,"names":["Harbor Mills Cooperative","K-FA"],"refused":true},
  {"name":"a company name written in another case","text":"k-fa may apply for this program.","quote":"Firms with up to 1,500 employees may apply for this program.","quote_found":true,"names":["Harbor Mills Cooperative","K-FA"],"refused":true},
  {"name":"a public record: the checked quote names it too","text":"Harbor Mills Cooperative received an award in 2024.","quote":"Past recipients include Harbor Mills Cooperative of Kansas, which received an award in 2024.","quote_found":true,"names":["Harbor Mills Cooperative","K-FA"],"refused":false},
  {"name":"the quote names it in another case","text":"HARBOR MILLS COOPERATIVE received an award in 2024.","quote":"Past recipients include Harbor Mills Cooperative of Kansas, which received an award in 2024.","quote_found":true,"names":["Harbor Mills Cooperative"],"refused":false},
  {"name":"a quote that could not be checked is never the record","text":"Harbor Mills Cooperative received an award in 2024.","quote":"Past recipients include Harbor Mills Cooperative of Kansas, which received an award in 2024.","quote_found":false,"names":["Harbor Mills Cooperative","K-FA"],"refused":true},
  {"name":"whole words only","text":"Harbor Mills Cooperatives may apply.","quote":"Firms with up to 1,500 employees may apply for this program.","quote_found":true,"names":["Harbor Mills Cooperative","K-FA"],"refused":false},
  {"name":"a curly apostrophe in the words","text":"Maria\u2019s Bakery may apply.","quote":"Firms with up to 1,500 employees may apply for this program.","quote_found":true,"names":["Maria's Bakery"],"refused":true},
  {"name":"no customers","text":"Harbor Mills Cooperative can apply.","quote":"Firms with up to 1,500 employees may apply for this program.","quote_found":true,"names":[],"refused":false}
]$name_cases$::jsonb) c;
create temp table date_cases as select c from jsonb_array_elements($date_cases$[
  {"name":"the four forms, a day the month lacks and month 13","text":"Due 2027-03-16, 3/2/2027, March 16th 2027, 2 Mar. 2027, Feb. 30, 2027 and 13/1/2027.","dates":["2027-03-02","2027-03-16"],"rest":"Due  ,  ,  ,  , Feb. 30, 2027 and 13/1/2027."},
  {"name":"an ISO date","text":"Awarded 2024-05-01.","dates":["2024-05-01"],"rest":"Awarded  ."},
  {"name":"whitespace runs inside a date","text":"Founded on June\n15,  2009 in Kansas.","dates":["2009-06-15"],"rest":"Founded on   in Kansas."},
  {"name":"a day of a month","text":"Letters are due on the 1st of May 2024.","dates":["2024-05-01"],"rest":"Letters are due on the  ."},
  {"name":"Sept. and a lower-case month","text":"Sept. 5, 2026 and may 5, 2027","dates":["2026-09-05","2027-05-05"],"rest":"  and  "},
  {"name":"a leap day, and one in a year without it","text":"29 February 2024 and 29 February 2023","dates":["2024-02-29"],"rest":"  and 29 February 2023"},
  {"name":"a year under 100 is read as 19xx for the leap day","text":"0096-02-29 and 0099-02-29","dates":["0096-02-29"],"rest":"  and 0099-02-29"},
  {"name":"numbers but no date","text":"16 pages by 2027","dates":[],"rest":"16 pages by 2027"},
  {"name":"a date inside another date's words: the longest is taken out first","text":"Due 1/2/2027 or 11/2/2027.","dates":["2027-01-02","2027-11-02"],"rest":"Due   or  ."},
  {"name":"the shorter date written first","text":"From 2/1/2027 to 12/1/2027","dates":["2027-02-01","2027-12-01"],"rest":"From   to  "}
]$date_cases$::jsonb) c;
create temp table pattern_numbers as select $pattern_numbers${"award_ids":[11,12,13,14],"m":4,"capped":false,"listings":["10.351"],"fiscal_years":[2024,2025],"kinds":{"recipient_class_share":{"n":3,"numbers":{"small_business":2,"nonprofit":1,"no_class":1}},"amount_range":{"n":4,"numbers":{"p10_cents":100000,"median_cents":250000,"p90_cents":400000}},"state_share":{"n":4,"numbers":{"KS":3,"NE":1,"no_state":0}},"awards_per_fiscal_year":{"n":4,"numbers":{"2024":1,"2025":3,"no_year":0}},"repeat_recipients":{"n":1,"numbers":{"recipients":3,"repeat_recipients":1,"no_recipient":0}}}}$pattern_numbers$::jsonb as a;
create temp table pattern_cases as select c from jsonb_array_elements($pattern_cases$[
  {"name":"a recipient class: its count, and the records with and without a class","kind":"recipient_class_share","filters":{"recipient_class":"small_business"},"value":{"pattern_kind":"recipient_class_share","query":{"listings":["10.351"],"fiscal_years":[2024,2025],"filters":{"recipient_class":"small_business"}},"m":4,"n":2,"numbers":{"no_class":1,"with_class":3},"capped":false}},
  {"name":"a state: its count, and the records with and without a state","kind":"state_share","filters":{"state":"KS"},"value":{"pattern_kind":"state_share","query":{"listings":["10.351"],"fiscal_years":[2024,2025],"filters":{"state":"KS"}},"m":4,"n":3,"numbers":{"no_state":0,"with_state":4},"capped":false}},
  {"name":"the amount range","kind":"amount_range","filters":{},"value":{"pattern_kind":"amount_range","query":{"listings":["10.351"],"fiscal_years":[2024,2025],"filters":{}},"m":4,"n":4,"numbers":{"p10_cents":100000,"median_cents":250000,"p90_cents":400000},"capped":false}},
  {"name":"the records per fiscal year","kind":"awards_per_fiscal_year","filters":{},"value":{"pattern_kind":"awards_per_fiscal_year","query":{"listings":["10.351"],"fiscal_years":[2024,2025],"filters":{}},"m":4,"n":4,"numbers":{"2024":1,"2025":3,"no_year":0},"capped":false}},
  {"name":"repeat recipients","kind":"repeat_recipients","filters":{},"value":{"pattern_kind":"repeat_recipients","query":{"listings":["10.351"],"fiscal_years":[2024,2025],"filters":{}},"m":4,"n":1,"numbers":{"recipients":3,"repeat_recipients":1,"no_recipient":0},"capped":false}},
  {"name":"a class the records do not hold","kind":"recipient_class_share","filters":{"recipient_class":"tribal"},"value":null},
  {"name":"the records with no class are not a class","kind":"recipient_class_share","filters":{"recipient_class":"no_class"},"value":null},
  {"name":"a state the records do not hold","kind":"state_share","filters":{"state":"TX"},"value":null},
  {"name":"a share with no filter","kind":"state_share","filters":{},"value":null},
  {"name":"a filter on a kind that takes none","kind":"amount_range","filters":{"state":"KS"},"value":null},
  {"name":"two filters","kind":"recipient_class_share","filters":{"recipient_class":"small_business","state":"KS"},"value":null},
  {"name":"a share filtered by the other kind's field","kind":"recipient_class_share","filters":{"state":"KS"},"value":null},
  {"name":"a kind that is not one of the five","kind":"winners","filters":{},"value":null}
]$pattern_cases$::jsonb) c;

select ok((select count(*) >= 8 from name_cases) and (select count(*) >= 8 from date_cases), 'both tables are copied in');
select is(array(select c ->> 'name' from name_cases
                where private.grant_names_customer(c ->> 'text', c ->> 'quote', (c ->> 'quote_found')::boolean,
                                                   array(select jsonb_array_elements_text(c -> 'names')))
                      is distinct from (c ->> 'refused')::boolean),
  '{}'::text[], 'grant_names_customer refuses exactly the statements namesCustomer refuses');
select is(array(select c ->> 'name' from date_cases
                where array(select d from private.grant_dates_of(c ->> 'text') d order by 1)
                      is distinct from array(select jsonb_array_elements_text(c -> 'dates') order by 1)),
  '{}'::text[], 'grant_dates_of reads the whole dates datesIn reads');
select is(array(select c ->> 'name' from date_cases where private.grant_without_dates(c ->> 'text') is distinct from c ->> 'rest'),
  '{}'::text[], 'grant_without_dates leaves the words withoutDates leaves');
select is(array(select c ->> 'name' from pattern_cases, pattern_numbers p
                where private.grant_pattern_value(p.a, c ->> 'kind', c -> 'filters') is distinct from nullif(c -> 'value', 'null'::jsonb)),
  '{}'::text[], 'grant_pattern_value gives the value patternValue gives, or none');

select * from finish();
rollback;
