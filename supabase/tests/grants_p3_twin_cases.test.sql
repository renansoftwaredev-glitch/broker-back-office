begin;
create extension if not exists pgtap with schema extensions;
select plan(11);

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
--  * Task 42d (20261124100139_grants_gate_fix_five.sql): two overlapping dates of one length are taken out in code-unit order (Minor 2);
--    private.grant_rule_need_key, the fact key a rule kind reads (the TypeScript side proves each with the engine); private.grant_need_differs
--    against needDiffers (eval gap 6); private.grant_evidence_held against heldEvidence (ruling T42c-b), with SHOWN_BY_FACT's pair; and
--    private.grant_known_fact_ids against knownFacts (Minor 8, ruling T42b-b). grant_claim_valid calls each (grants_p3_gate_fix_five.test.sql).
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
  {"name":"the shorter date written first","text":"From 2/1/2027 to 12/1/2027","dates":["2027-02-01","2027-12-01"],"rest":"From   to  "},
  {"name":"two dates of one length that overlap: code-unit order breaks the tie","text":"1/2/2027-2-3","dates":["2027-01-02","2027-02-03"],"rest":" -2-3"}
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
create temp table shown_by_fact as select $shown_by_fact${"registration":"registrations"}$shown_by_fact$::jsonb as m;
create temp table rule_need_cases as select c from jsonb_array_elements($rule_need_cases$[
  {"name":"a head count limit reads the employees fact","kind":"max_employees","rule":{"max":50},"needs_fact_key":"employees"},
  {"name":"a NAICS rule reads the NAICS code","kind":"naics","rule":{"prefixes":["5415"]},"needs_fact_key":"naics"},
  {"name":"years in business read the founding date","kind":"min_years","rule":{"years":3},"needs_fact_key":"founded_on"},
  {"name":"a revenue floor reads annual revenue","kind":"min_revenue","rule":{"cents":10000000},"needs_fact_key":"annual_revenue"},
  {"name":"a revenue ceiling reads annual revenue","kind":"max_revenue","rule":{"cents":500000000},"needs_fact_key":"annual_revenue"},
  {"name":"a certification reads the certifications","kind":"certification","rule":{"name":"hubzone"},"needs_fact_key":"certifications"},
  {"name":"a registration reads the registrations","kind":"registration","rule":{"name":"sam_gov"},"needs_fact_key":"registrations"},
  {"name":"an award range reads the amount wanted","kind":"request_range","rule":{"ceiling_cents":5000000},"needs_fact_key":"desired_amount"},
  {"name":"a for-profit rule reads the type of organization","kind":"for_profit","rule":{"for_profit":true},"needs_fact_key":"entity_type"},
  {"name":"a location by state reads the state","kind":"location","rule":{"states":["KS"],"basis":"state"},"needs_fact_key":"state"},
  {"name":"a location with no basis is by state","kind":"location","rule":{"states":["KS"]},"needs_fact_key":"state"},
  {"name":"a location by service area reads the service area","kind":"location","rule":{"states":["KS"],"basis":"service_area"},"needs_fact_key":"service_area"},
  {"name":"a location on a basis the engine does not know: no need","kind":"location","rule":{"states":["KS"],"basis":"county"},"needs_fact_key":null},
  {"name":"a head count limit the engine cannot read still concerns the head count","kind":"max_employees","rule":{},"needs_fact_key":"employees"},
  {"name":"who may apply reads more than one fact: no need","kind":"applicant_type","rule":{"codes":["23"]},"needs_fact_key":null},
  {"name":"a size standard reads several facts: no need","kind":"small_business_size","rule":{"standard":"program","basis":"employees","max_employees":500,"include_affiliates":true},"needs_fact_key":null},
  {"name":"a cost share reads several facts and words: no need","kind":"cost_share","rule":{"required":true},"needs_fact_key":null},
  {"name":"a rule staff judge by hand: no need","kind":"other","rule":{},"needs_fact_key":null},
  {"name":"a kind the engine does not know: no need","kind":"years_in_operation","rule":{},"needs_fact_key":null}
]$rule_need_cases$::jsonb) c;
create temp table need_cases as select c from jsonb_array_elements($need_cases$[
  {"name":"an untyped rule creates any need","claim":{"needed_fact_key":"employees","needed_doc_kind":null},"row":{"needs_fact_key":null,"needs_doc_kind":null},"differs":false},
  {"name":"a need in words is not compared","claim":{"needed_fact_key":null,"needed_doc_kind":null},"row":{"needs_fact_key":"employees","needs_doc_kind":null},"differs":false},
  {"name":"the rule's own fact key","claim":{"needed_fact_key":"employees","needed_doc_kind":null},"row":{"needs_fact_key":"employees","needs_doc_kind":null},"differs":false},
  {"name":"another fact key","claim":{"needed_fact_key":"founded_on","needed_doc_kind":null},"row":{"needs_fact_key":"employees","needs_doc_kind":null},"differs":true},
  {"name":"a document for a rule that reads a fact","claim":{"needed_fact_key":null,"needed_doc_kind":"support_letter"},"row":{"needs_fact_key":"employees","needs_doc_kind":null},"differs":true},
  {"name":"the attachment's own document kind","claim":{"needed_fact_key":null,"needed_doc_kind":"support_letter"},"row":{"needs_fact_key":null,"needs_doc_kind":"support_letter"},"differs":false},
  {"name":"another document kind","claim":{"needed_fact_key":null,"needed_doc_kind":"project_budget"},"row":{"needs_fact_key":null,"needs_doc_kind":"support_letter"},"differs":true},
  {"name":"a fact key for an attachment","claim":{"needed_fact_key":"employees","needed_doc_kind":null},"row":{"needs_fact_key":null,"needs_doc_kind":"support_letter"},"differs":true},
  {"name":"a registration document for a rule that reads the registrations","claim":{"needed_fact_key":null,"needed_doc_kind":"registration"},"row":{"needs_fact_key":"registrations","needs_doc_kind":null},"differs":false},
  {"name":"the registrations fact for a registration attachment","claim":{"needed_fact_key":"registrations","needed_doc_kind":null},"row":{"needs_fact_key":null,"needs_doc_kind":"registration"},"differs":false},
  {"name":"a registration document for a rule that reads another fact","claim":{"needed_fact_key":null,"needed_doc_kind":"registration"},"row":{"needs_fact_key":"certifications","needs_doc_kind":null},"differs":true}
]$need_cases$::jsonb) c;
create temp table held_cases as select c from jsonb_array_elements($held_cases$[
  {"name":"a fact key in hand","claim":{"needed_fact_key":"desired_amount","needed_doc_kind":null,"needed_other":null},"usable_keys":["desired_amount"],"held_kinds":[],"reason":"fact_already_usable"},
  {"name":"a fact key not in hand","claim":{"needed_fact_key":"employees","needed_doc_kind":null,"needed_other":null},"usable_keys":["desired_amount"],"held_kinds":["business_plan"],"reason":null},
  {"name":"a document kind in hand","claim":{"needed_fact_key":null,"needed_doc_kind":"business_plan","needed_other":null},"usable_keys":[],"held_kinds":["business_plan"],"reason":"document_already_held"},
  {"name":"a document kind not in hand","claim":{"needed_fact_key":null,"needed_doc_kind":"support_letter","needed_other":null},"usable_keys":["desired_amount"],"held_kinds":["business_plan"],"reason":null},
  {"name":"a registration its confirmed fact shows","claim":{"needed_fact_key":null,"needed_doc_kind":"registration","needed_other":null},"usable_keys":["registrations"],"held_kinds":[],"reason":"fact_already_usable"},
  {"name":"a registration document in hand is the document","claim":{"needed_fact_key":null,"needed_doc_kind":"registration","needed_other":null},"usable_keys":["registrations"],"held_kinds":["registration"],"reason":"document_already_held"},
  {"name":"a registration with neither","claim":{"needed_fact_key":null,"needed_doc_kind":"registration","needed_other":null},"usable_keys":["certifications"],"held_kinds":[],"reason":null},
  {"name":"words that are exactly a usable fact's name","claim":{"needed_fact_key":null,"needed_doc_kind":null,"needed_other":"Amount wanted"},"usable_keys":["desired_amount"],"held_kinds":[],"reason":"fact_already_usable"},
  {"name":"the name in another case, with spaces and a full stop","claim":{"needed_fact_key":null,"needed_doc_kind":null,"needed_other":" amount WANTED. "},"usable_keys":["desired_amount"],"held_kinds":[],"reason":"fact_already_usable"},
  {"name":"a name with an apostrophe","claim":{"needed_fact_key":null,"needed_doc_kind":null,"needed_other":"Affiliates' employees"},"usable_keys":["affiliate_employees"],"held_kinds":[],"reason":"fact_already_usable"},
  {"name":"a fact's name that is not in hand","claim":{"needed_fact_key":null,"needed_doc_kind":null,"needed_other":"Annual revenue"},"usable_keys":["desired_amount"],"held_kinds":[],"reason":null},
  {"name":"other words, even with a fact's name in them","claim":{"needed_fact_key":null,"needed_doc_kind":null,"needed_other":"The amount wanted, in writing from the board"},"usable_keys":["desired_amount"],"held_kinds":[],"reason":null}
]$held_cases$::jsonb) c;
create temp table known_cases as select c from jsonb_array_elements($known_cases$[
  {"name":"the newest confirmed fact of a key, never an older one","today":"2026-11-20","facts":[{"id":1,"field_key":"employees","value":{"count":11,"basis":"employees"},"state":"confirmed","created_at":"2026-11-01T00:00:00Z","valid_until":null,"supersedes_id":null,"document_id":null,"quote":null},{"id":2,"field_key":"employees","value":{"count":12,"basis":"employees"},"state":"confirmed","created_at":"2026-11-05T00:00:00Z","valid_until":null,"supersedes_id":null,"document_id":null,"quote":null}],"known":[2]},
  {"name":"a key whose newest confirmed fact lost its document is not known: the older value never comes back","today":"2026-11-20","facts":[{"id":3,"field_key":"employees","value":{"count":11,"basis":"employees"},"state":"confirmed","created_at":"2026-11-01T00:00:00Z","valid_until":null,"supersedes_id":null,"document_id":null,"quote":null},{"id":4,"field_key":"employees","value":{"count":15,"basis":"employees"},"state":"confirmed","created_at":"2026-11-05T00:00:00Z","valid_until":null,"supersedes_id":null,"document_id":70,"quote":"[document disposed]"}],"known":[]},
  {"name":"an edit replaces the fact it edits; an unconfirmed edit leaves the key unknown","today":"2026-11-20","facts":[{"id":5,"field_key":"state","value":"KS","state":"confirmed","created_at":"2026-11-01T00:00:00Z","valid_until":null,"supersedes_id":null,"document_id":null,"quote":null},{"id":6,"field_key":"state","value":"NE","state":"confirmed","created_at":"2026-11-02T00:00:00Z","valid_until":null,"supersedes_id":5,"document_id":null,"quote":null},{"id":7,"field_key":"city","value":"Wichita","state":"confirmed","created_at":"2026-11-01T00:00:00Z","valid_until":null,"supersedes_id":null,"document_id":null,"quote":null},{"id":8,"field_key":"city","value":"Topeka","state":"unconfirmed","created_at":"2026-11-02T00:00:00Z","valid_until":null,"supersedes_id":7,"document_id":null,"quote":null}],"known":[6]},
  {"name":"unconfirmed, rejected and expired facts are none; an older confirmed one beside them stays","today":"2026-11-20","facts":[{"id":9,"field_key":"desired_amount","value":4000000,"state":"confirmed","created_at":"2026-11-01T00:00:00Z","valid_until":null,"supersedes_id":null,"document_id":null,"quote":null},{"id":10,"field_key":"desired_amount","value":5000000,"state":"unconfirmed","created_at":"2026-11-02T00:00:00Z","valid_until":null,"supersedes_id":null,"document_id":null,"quote":null},{"id":11,"field_key":"desired_amount","value":6000000,"state":"rejected","created_at":"2026-11-03T00:00:00Z","valid_until":null,"supersedes_id":null,"document_id":null,"quote":null},{"id":12,"field_key":"naics","value":"541511","state":"confirmed","created_at":"2026-11-01T00:00:00Z","valid_until":null,"supersedes_id":null,"document_id":null,"quote":null},{"id":13,"field_key":"naics","value":"541512","state":"confirmed","created_at":"2026-11-02T00:00:00Z","valid_until":"2026-11-19","supersedes_id":null,"document_id":null,"quote":null}],"known":[9,12]},
  {"name":"two facts of one time: the higher id is the newer; a staff judgement has no key","today":"2026-11-20","facts":[{"id":14,"field_key":"founded_on","value":"2009-06-15","state":"confirmed","created_at":"2026-11-01T00:00:00Z","valid_until":null,"supersedes_id":null,"document_id":null,"quote":null},{"id":15,"field_key":"founded_on","value":"2010-06-15","state":"confirmed","created_at":"2026-11-01T00:00:00Z","valid_until":null,"supersedes_id":null,"document_id":null,"quote":null},{"id":16,"field_key":null,"value":{"outcome":"met"},"state":"confirmed","created_at":"2026-11-01T00:00:00Z","valid_until":null,"supersedes_id":null,"document_id":null,"quote":null}],"known":[15]}
]$known_cases$::jsonb) c;
-- final review M-2: bannedWords and private.grant_banned_words on award wording
create temp table award_word_cases as select c from jsonb_array_elements($award_word_cases$[
  {"name":"a winning proposal","text":"Read a winning proposal first.","banned":true},
  {"name":"a winner","text":"The winner was a rural firm.","banned":true},
  {"name":"winners","text":"Past winners include three firms.","banned":true},
  {"name":"a winning grant","text":"This could be a winning grant for the bakery.","banned":true},
  {"name":"a successful application","text":"A successful application from 2024 is on file.","banned":true},
  {"name":"successful applications","text":"Two successful applications were read.","banned":true},
  {"name":"successful proposals, capitalised","text":"Successful proposals are kept here.","banned":true},
  {"name":"a winner after an accented letter","text":"\u00e9winner","banned":true},
  {"name":"a place name","text":"Winnipeg is in the service area.","banned":false},
  {"name":"inside a longer word","text":"The towns are twinning their programs.","banned":false},
  {"name":"after a digit","text":"1winner and _winner","banned":false},
  {"name":"a successful project","text":"A successful project ends on time and on budget.","banned":false},
  {"name":"an award record","text":"The award records show 12 recipients in 2025.","banned":false}
]$award_word_cases$::jsonb) c;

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

select is(array(select c ->> 'name' from rule_need_cases
                where private.grant_rule_need_key(c ->> 'kind', c -> 'rule') is distinct from c ->> 'needs_fact_key'),
  '{}'::text[], 'grant_rule_need_key names the fact key each rule kind reads, and none for a kind that reads several or none');
select is(array(select c ->> 'name' from need_cases
                where private.grant_need_differs(c -> 'claim' ->> 'needed_fact_key', c -> 'claim' ->> 'needed_doc_kind',
                                                 c -> 'row' ->> 'needs_fact_key', c -> 'row' ->> 'needs_doc_kind') is distinct from (c ->> 'differs')::boolean),
  '{}'::text[], 'grant_need_differs answers as needDiffers does');
select is(array(select c ->> 'name' from held_cases
                where private.grant_evidence_held(c -> 'claim' ->> 'needed_fact_key', c -> 'claim' ->> 'needed_doc_kind', c -> 'claim' ->> 'needed_other',
                                                  array(select jsonb_array_elements_text(c -> 'usable_keys')), array(select jsonb_array_elements_text(c -> 'held_kinds')))
                      is distinct from c ->> 'reason'),
  '{}'::text[], 'grant_evidence_held refuses exactly the requests heldEvidence drops, for its reason');
select ok((select count(*) from held_cases where c -> 'claim' ->> 'needed_doc_kind' = any (array(select jsonb_object_keys(m) from shown_by_fact))) >= 2
          and (select count(*) from need_cases where c -> 'claim' ->> 'needed_doc_kind' = any (array(select jsonb_object_keys(m) from shown_by_fact))) >= 2,
  'the pair SHOWN_BY_FACT holds is answered by both helpers');
select is(array(select c ->> 'name' from known_cases
                where private.grant_known_fact_ids(c -> 'facts', (c ->> 'today')::date)
                      is distinct from array(select x::bigint from jsonb_array_elements_text(c -> 'known') x order by 1)),
  '{}'::text[], 'grant_known_fact_ids keeps the facts knownFacts keeps');
select is(array(select c ->> 'name' from award_word_cases where private.grant_banned_words(c ->> 'text') is distinct from (c ->> 'banned')::boolean),
  '{}'::text[], 'grant_banned_words refuses exactly the award wording bannedWords refuses');

select * from finish();
rollback;
