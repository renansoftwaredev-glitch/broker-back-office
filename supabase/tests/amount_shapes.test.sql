begin;
create extension if not exists pgtap with schema extensions;
select plan(2);

-- Self-contained, as every file (tests/unit/scripts/pgtap-guard.test.ts): every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- C600 fix round 2 (ruling EN1002, item 4): the one case table of the amount shapes. private.mask_amounts must give `masked` for each `said`
-- (here), and the AI text check (hasAmount in src/lib/ai/amounts.ts) must find an amount exactly where `masked` differs from `said`
-- (tests/unit/ai/amount-shapes.test.ts reads the rows between the two markers). One row a line, two U& strings (\XXXX and \+XXXXXX escapes),
-- then `funding_only` (C600 fix 2b): a bare shape with no money mark (50k, 1.5M, 50,000) that the AI text check counts only for a funding
-- client; every other client's AI may write "a 50k BTU unit". The mask (funding only already) masks them all.
-- A shape added to either side is added here, so the two cannot drift.
create temp table shapes (n serial, said text, masked text, funding_only boolean);
insert into shapes (said, masked, funding_only) values
-- shapes:begin
(U&'Pay $400.00 now', U&'Pay [amount] now', false),
(U&'$5k', U&'[amount]', false),
(U&'a 50k BTU unit', U&'a [amount] BTU unit', true),
(U&'Your invoice for $1,200.00 is due.', U&'Your invoice for [amount] is due.', false),
(U&'$ 50 now', U&'[amount] now', false),
(U&'$  50', U&'[amount]', false),
(U&'$.50', U&'[amount]', false),
(U&'$ 5 000', U&'[amount]', false),
(U&'5000$', U&'[amount]', false),
(U&'5.000 EUR', U&'[amount]', false),
(U&'EUR 5.000,00', U&'[amount]', false),
(U&'USD  50000', U&'[amount]', false),
(U&'usd 75.10', U&'[amount]', false),
(U&'\20AC20 and \00A35', U&'[amount] and [amount]', false),
(U&'$1.5M back', U&'[amount] back', false),
(U&'$2 million total', U&'[amount] total', false),
(U&'50 dollars', U&'[amount]', false),
(U&'1,200.00 USD', U&'[amount]', false),
(U&'50k', U&'[amount]', true),
(U&'5 grand', U&'[amount]', false),
(U&'50,000', U&'[amount]', true),
(U&'50,000.00', U&'[amount]', true),
(U&'50k dollars', U&'[amount]', false),
(U&'50K USD', U&'[amount]', false),
(U&'1.5 million dollars', U&'[amount]', false),
(U&'50 thousand dollars', U&'[amount]', false),
(U&'1.5k dollars', U&'[amount]', false),
(U&'1.200.000 dollars', U&'[amount]', false),
(U&'10 mil', U&'[amount]', true),
(U&'$5-10k', U&'[amount]', false),
(U&'5 to 10k', U&'[amount]', true),
(U&'$5 - $10', U&'[amount]', false),
(U&'fifty thousand dollars', U&'[amount]', false),
(U&'five grand', U&'[amount]', false),
(U&'a hundred bucks', U&'[amount]', false),
(U&'two bucks', U&'[amount]', false),
(U&'\FF04400.00', U&'[amount]', false),
(U&'$4\200B00.00', U&'[amount]', false),
(U&'I owe 5\00ADk.', U&'I owe [amount].', true),
(U&'a 500-dollar fee', U&'a [amount] fee', false),
(U&'50 US dollars', U&'[amount]', false),
(U&'50 U.S. dollars', U&'[amount]', false),
(U&'1500 Canadian dollars', U&'[amount]', false),
(U&'50 American dollars', U&'[amount]', false),
(U&'1.5M', U&'[amount]', true),
(U&'1.2B', U&'[amount]', true),
(U&'1.5 MM', U&'[amount]', true),
(U&'5-$10', U&'[amount]', false),
(U&'between 50 and 75k', U&'between [amount]', true),
(U&'call us 50 dollars', U&'call us [amount]', false),
(U&'Room \FF14\FF10\FF10, pay $400', U&'Room 400, pay [amount]', false),
(U&'$4\200D00.00', U&'[amount]', false),
(U&'\+01F468\200D\+01F469\200D\+01F467 pay $50', U&'\+01F468\200D\+01F469\200D\+01F467 pay [amount]', false),
(U&'\0645\06CC\200C\062E\0648\0627\0647\0645 $50', U&'\0645\06CC\200C\062E\0648\0627\0647\0645 [amount]', false),
(U&'Room 101 at 3:30, call 555-1234 on 5/1/2026', U&'Room 101 at 3:30, call 555-1234 on 5/1/2026', false),
(U&'(312) 555-0142', U&'(312) 555-0142', false),
(U&'3 trucks', U&'3 trucks', false),
(U&'1234 K Street', U&'1234 K Street', false),
(U&'1234 Grand Avenue', U&'1234 Grand Avenue', false),
(U&'100 Grand Ave', U&'100 Grand Ave', false),
(U&'2026-11-22 10:30am', U&'2026-11-22 10:30am', false),
(U&'5 miles in 2 weeks', U&'5 miles in 2 weeks', false),
(U&'Suite 200', U&'Suite 200', false),
(U&'a few dollars', U&'a few dollars', false),
(U&'two thousand twenty-six', U&'two thousand twenty-six', false),
(U&'5km run', U&'5km run', false),
(U&'I have 5 kids', U&'I have 5 kids', false),
(U&'version 1.200.000', U&'version 1.200.000', false),
(U&'between 2 and 3 trucks', U&'between 2 and 3 trucks', false),
(U&'Thank you, 5 - 7 days', U&'Thank you, 5 - 7 days', false),
(U&'Caf\00E9 \FF21 at 3pm', U&'Caf\00E9 \FF21 at 3pm', false),
(U&'2M', U&'2M', false),
(U&'2 MM', U&'2 MM', false),
(U&'5 K', U&'5 K', false),
(U&'fifty k', U&'fifty k', false),
(U&'fifty thousand', U&'fifty thousand', false),
(U&'half a million', U&'half a million', false),
(U&'A dollar sign alone: no amount', U&'A dollar sign alone: no amount', false),
-- shapes:end
(null, null, null);
delete from shapes where said is null;

select results_eq('select private.mask_amounts(said) from shapes order by n', 'select masked from shapes order by n',
  'private.mask_amounts gives each case of the table');
select is((select count(*)::int from shapes), 78, 'the table''s 78 cases');

select * from finish();
rollback;
