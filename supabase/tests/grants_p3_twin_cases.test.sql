begin;
create extension if not exists pgtap with schema extensions;
select plan(4);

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
  {"name":"numbers but no date","text":"16 pages by 2027","dates":[],"rest":"16 pages by 2027"}
]$date_cases$::jsonb) c;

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

select * from finish();
rollback;
