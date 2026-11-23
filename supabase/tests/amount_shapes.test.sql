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
-- (tests/unit/ai/amount-shapes.test.ts reads the rows between the two markers). One row a line, two U& strings (\XXXX and \+XXXXXX escapes).
-- A shape added to either side is added here, so the two cannot drift.
create temp table shapes (n serial, said text, masked text);
insert into shapes (said, masked) values
-- shapes:begin
(U&'Pay $400.00 now', U&'Pay [amount] now'),
(U&'Your invoice for $1,200.00 is due.', U&'Your invoice for [amount] is due.'),
(U&'$ 50 now', U&'[amount] now'),
(U&'$  50', U&'[amount]'),
(U&'$.50', U&'[amount]'),
(U&'$ 5 000', U&'[amount]'),
(U&'5000$', U&'[amount]'),
(U&'5.000 EUR', U&'[amount]'),
(U&'EUR 5.000,00', U&'[amount]'),
(U&'USD  50000', U&'[amount]'),
(U&'usd 75.10', U&'[amount]'),
(U&'\20AC20 and \00A35', U&'[amount] and [amount]'),
(U&'$1.5M back', U&'[amount] back'),
(U&'$2 million total', U&'[amount] total'),
(U&'50 dollars', U&'[amount]'),
(U&'1,200.00 USD', U&'[amount]'),
(U&'50k', U&'[amount]'),
(U&'5 grand', U&'[amount]'),
(U&'50,000', U&'[amount]'),
(U&'50,000.00', U&'[amount]'),
(U&'50k dollars', U&'[amount]'),
(U&'50K USD', U&'[amount]'),
(U&'1.5 million dollars', U&'[amount]'),
(U&'50 thousand dollars', U&'[amount]'),
(U&'1.5k dollars', U&'[amount]'),
(U&'1.200.000 dollars', U&'[amount]'),
(U&'10 mil', U&'[amount]'),
(U&'$5-10k', U&'[amount]'),
(U&'5 to 10k', U&'[amount]'),
(U&'$5 - $10', U&'[amount]'),
(U&'fifty thousand dollars', U&'[amount]'),
(U&'five grand', U&'[amount]'),
(U&'a hundred bucks', U&'[amount]'),
(U&'two bucks', U&'[amount]'),
(U&'\FF04400.00', U&'[amount]'),
(U&'$4\200B00.00', U&'[amount]'),
(U&'I owe 5\00ADk.', U&'I owe [amount].'),
(U&'a 500-dollar fee', U&'a [amount] fee'),
(U&'50 US dollars', U&'[amount]'),
(U&'50 U.S. dollars', U&'[amount]'),
(U&'1500 Canadian dollars', U&'[amount]'),
(U&'50 American dollars', U&'[amount]'),
(U&'1.5M', U&'[amount]'),
(U&'1.2B', U&'[amount]'),
(U&'1.5 MM', U&'[amount]'),
(U&'5-$10', U&'[amount]'),
(U&'between 50 and 75k', U&'between [amount]'),
(U&'call us 50 dollars', U&'call us [amount]'),
(U&'Room \FF14\FF10\FF10, pay $400', U&'Room 400, pay [amount]'),
(U&'$4\200D00.00', U&'[amount]'),
(U&'\+01F468\200D\+01F469\200D\+01F467 pay $50', U&'\+01F468\200D\+01F469\200D\+01F467 pay [amount]'),
(U&'\0645\06CC\200C\062E\0648\0627\0647\0645 $50', U&'\0645\06CC\200C\062E\0648\0627\0647\0645 [amount]'),
(U&'Room 101 at 3:30, call 555-1234 on 5/1/2026', U&'Room 101 at 3:30, call 555-1234 on 5/1/2026'),
(U&'(312) 555-0142', U&'(312) 555-0142'),
(U&'3 trucks', U&'3 trucks'),
(U&'1234 K Street', U&'1234 K Street'),
(U&'1234 Grand Avenue', U&'1234 Grand Avenue'),
(U&'100 Grand Ave', U&'100 Grand Ave'),
(U&'2026-11-22 10:30am', U&'2026-11-22 10:30am'),
(U&'5 miles in 2 weeks', U&'5 miles in 2 weeks'),
(U&'Suite 200', U&'Suite 200'),
(U&'a few dollars', U&'a few dollars'),
(U&'two thousand twenty-six', U&'two thousand twenty-six'),
(U&'5km run', U&'5km run'),
(U&'I have 5 kids', U&'I have 5 kids'),
(U&'version 1.200.000', U&'version 1.200.000'),
(U&'between 2 and 3 trucks', U&'between 2 and 3 trucks'),
(U&'Thank you, 5 - 7 days', U&'Thank you, 5 - 7 days'),
(U&'Caf\00E9 \FF21 at 3pm', U&'Caf\00E9 \FF21 at 3pm'),
(U&'2M', U&'2M'),
(U&'2 MM', U&'2 MM'),
(U&'5 K', U&'5 K'),
(U&'fifty k', U&'fifty k'),
(U&'fifty thousand', U&'fifty thousand'),
(U&'half a million', U&'half a million'),
(U&'A dollar sign alone: no amount', U&'A dollar sign alone: no amount'),
-- shapes:end
(null, null);
delete from shapes where said is null;

select results_eq('select private.mask_amounts(said) from shapes order by n', 'select masked from shapes order by n',
  'private.mask_amounts gives each case of the table');
select is((select count(*)::int from shapes), 76, 'the table''s 76 cases');

select * from finish();
rollback;
