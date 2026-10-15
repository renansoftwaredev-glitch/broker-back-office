-- Task 92-3: sensitive-text guards (carries C119 and C120, E1 triage l.167 and l.122). Each function is re-created from its newest body:
-- private.sensitive_kind (20261009110510_sensitive_guard_v2.sql), private.mask_sensitive (20261011050735_send_gate.sql), and
-- private.redact_text and private.redact_json (20261015160232_estimates.sql). private.reject_sensitive (the CR020 trigger) is unchanged: it
-- calls private.sensitive_kind by name. The TypeScript twins change in the same commit (src/lib/funding/sensitive.ts, src/lib/automation/
-- redact.ts); supabase/tests/sensitive_guard.test.sql holds the case table both run.
--
-- C119: every script's decimal digits count as 0-9 (Arabic-Indic, Devanagari, fullwidth and the rest: the same number to whoever reads it).
-- SQL has no digit-value function, so private.ascii_digits translates the 760 decimal digits outside ASCII (Unicode 17, the Node version the
-- twin runs on; its \p{Nd}) to 0-9, one character for one. Unicode gives each script its digits as ten code points in a row, zero first, so
-- the table is each run's position modulo 10, written as escapes. A text with none of them (the bracket test, linear) is returned as it is,
-- so plain text pays one regex scan, never the translate.
-- C120: a link token after a slash encoded twice (%252F) or more (%25252F) is masked as one after "/" or "%2F" is.
-- Also (found here): private.redact_json's quick test skipped the unsubscribe and review links (/u/, /r/: "<ids>.<token>"), so a JSON
-- value holding only such a link kept its token; the test now names them, as private.redact_text masks them.
-- Changes in mask_sensitive: it reads the text with its digits as 0-9 (v), and its every-digit fallback covers every script's. When a text
-- holds a number, its other digits come back as 0-9 too (redact's TypeScript twin returns the folded text the same way); a text with no
-- number is returned unchanged.

create or replace function private.ascii_digits(p_text text) returns text
language sql immutable strict parallel safe set search_path = ''
as $$
  select case
    when p_text ~ (U&'[' ||
      U&'\0660-\0669\06F0-\06F9\07C0-\07C9\0966-\096F\09E6-\09EF\0A66-\0A6F\0AE6-\0AEF\0B66-\0B6F\0BE6-\0BEF\0C66-\0C6F' ||
      U&'\0CE6-\0CEF\0D66-\0D6F\0DE6-\0DEF\0E50-\0E59\0ED0-\0ED9\0F20-\0F29\1040-\1049\1090-\1099\17E0-\17E9\1810-\1819' ||
      U&'\1946-\194F\19D0-\19D9\1A80-\1A89\1A90-\1A99\1B50-\1B59\1BB0-\1BB9\1C40-\1C49\1C50-\1C59\A620-\A629\A8D0-\A8D9' ||
      U&'\A900-\A909\A9D0-\A9D9\A9F0-\A9F9\AA50-\AA59\ABF0-\ABF9\FF10-\FF19\+0104A0-\+0104A9\+010D30-\+010D39\+010D40-\+010D49\+011066-\+01106F' ||
      U&'\+0110F0-\+0110F9\+011136-\+01113F\+0111D0-\+0111D9\+0112F0-\+0112F9\+011450-\+011459\+0114D0-\+0114D9\+011650-\+011659\+0116C0-\+0116C9\+0116D0-\+0116E3\+011730-\+011739' ||
      U&'\+0118E0-\+0118E9\+011950-\+011959\+011BF0-\+011BF9\+011C50-\+011C59\+011D50-\+011D59\+011DA0-\+011DA9\+011DE0-\+011DE9\+011F50-\+011F59\+016130-\+016139\+016A60-\+016A69' ||
      U&'\+016AC0-\+016AC9\+016B50-\+016B59\+016D70-\+016D79\+01CCF0-\+01CCF9\+01D7CE-\+01D7FF\+01E140-\+01E149\+01E2F0-\+01E2F9\+01E4F0-\+01E4F9\+01E5F1-\+01E5FA\+01E950-\+01E959' ||
      U&'\+01FBF0-\+01FBF9' ||
      ']')
    then translate(p_text,
      U&'\0660\0661\0662\0663\0664\0665\0666\0667\0668\0669\06F0\06F1\06F2\06F3\06F4\06F5\06F6\06F7\06F8\06F9' ||
      U&'\07C0\07C1\07C2\07C3\07C4\07C5\07C6\07C7\07C8\07C9\0966\0967\0968\0969\096A\096B\096C\096D\096E\096F' ||
      U&'\09E6\09E7\09E8\09E9\09EA\09EB\09EC\09ED\09EE\09EF\0A66\0A67\0A68\0A69\0A6A\0A6B\0A6C\0A6D\0A6E\0A6F' ||
      U&'\0AE6\0AE7\0AE8\0AE9\0AEA\0AEB\0AEC\0AED\0AEE\0AEF\0B66\0B67\0B68\0B69\0B6A\0B6B\0B6C\0B6D\0B6E\0B6F' ||
      U&'\0BE6\0BE7\0BE8\0BE9\0BEA\0BEB\0BEC\0BED\0BEE\0BEF\0C66\0C67\0C68\0C69\0C6A\0C6B\0C6C\0C6D\0C6E\0C6F' ||
      U&'\0CE6\0CE7\0CE8\0CE9\0CEA\0CEB\0CEC\0CED\0CEE\0CEF\0D66\0D67\0D68\0D69\0D6A\0D6B\0D6C\0D6D\0D6E\0D6F' ||
      U&'\0DE6\0DE7\0DE8\0DE9\0DEA\0DEB\0DEC\0DED\0DEE\0DEF\0E50\0E51\0E52\0E53\0E54\0E55\0E56\0E57\0E58\0E59' ||
      U&'\0ED0\0ED1\0ED2\0ED3\0ED4\0ED5\0ED6\0ED7\0ED8\0ED9\0F20\0F21\0F22\0F23\0F24\0F25\0F26\0F27\0F28\0F29' ||
      U&'\1040\1041\1042\1043\1044\1045\1046\1047\1048\1049\1090\1091\1092\1093\1094\1095\1096\1097\1098\1099' ||
      U&'\17E0\17E1\17E2\17E3\17E4\17E5\17E6\17E7\17E8\17E9\1810\1811\1812\1813\1814\1815\1816\1817\1818\1819' ||
      U&'\1946\1947\1948\1949\194A\194B\194C\194D\194E\194F\19D0\19D1\19D2\19D3\19D4\19D5\19D6\19D7\19D8\19D9' ||
      U&'\1A80\1A81\1A82\1A83\1A84\1A85\1A86\1A87\1A88\1A89\1A90\1A91\1A92\1A93\1A94\1A95\1A96\1A97\1A98\1A99' ||
      U&'\1B50\1B51\1B52\1B53\1B54\1B55\1B56\1B57\1B58\1B59\1BB0\1BB1\1BB2\1BB3\1BB4\1BB5\1BB6\1BB7\1BB8\1BB9' ||
      U&'\1C40\1C41\1C42\1C43\1C44\1C45\1C46\1C47\1C48\1C49\1C50\1C51\1C52\1C53\1C54\1C55\1C56\1C57\1C58\1C59' ||
      U&'\A620\A621\A622\A623\A624\A625\A626\A627\A628\A629\A8D0\A8D1\A8D2\A8D3\A8D4\A8D5\A8D6\A8D7\A8D8\A8D9' ||
      U&'\A900\A901\A902\A903\A904\A905\A906\A907\A908\A909\A9D0\A9D1\A9D2\A9D3\A9D4\A9D5\A9D6\A9D7\A9D8\A9D9' ||
      U&'\A9F0\A9F1\A9F2\A9F3\A9F4\A9F5\A9F6\A9F7\A9F8\A9F9\AA50\AA51\AA52\AA53\AA54\AA55\AA56\AA57\AA58\AA59' ||
      U&'\ABF0\ABF1\ABF2\ABF3\ABF4\ABF5\ABF6\ABF7\ABF8\ABF9\FF10\FF11\FF12\FF13\FF14\FF15\FF16\FF17\FF18\FF19' ||
      U&'\+0104A0\+0104A1\+0104A2\+0104A3\+0104A4\+0104A5\+0104A6\+0104A7\+0104A8\+0104A9\+010D30\+010D31\+010D32\+010D33\+010D34\+010D35\+010D36\+010D37\+010D38\+010D39' ||
      U&'\+010D40\+010D41\+010D42\+010D43\+010D44\+010D45\+010D46\+010D47\+010D48\+010D49\+011066\+011067\+011068\+011069\+01106A\+01106B\+01106C\+01106D\+01106E\+01106F' ||
      U&'\+0110F0\+0110F1\+0110F2\+0110F3\+0110F4\+0110F5\+0110F6\+0110F7\+0110F8\+0110F9\+011136\+011137\+011138\+011139\+01113A\+01113B\+01113C\+01113D\+01113E\+01113F' ||
      U&'\+0111D0\+0111D1\+0111D2\+0111D3\+0111D4\+0111D5\+0111D6\+0111D7\+0111D8\+0111D9\+0112F0\+0112F1\+0112F2\+0112F3\+0112F4\+0112F5\+0112F6\+0112F7\+0112F8\+0112F9' ||
      U&'\+011450\+011451\+011452\+011453\+011454\+011455\+011456\+011457\+011458\+011459\+0114D0\+0114D1\+0114D2\+0114D3\+0114D4\+0114D5\+0114D6\+0114D7\+0114D8\+0114D9' ||
      U&'\+011650\+011651\+011652\+011653\+011654\+011655\+011656\+011657\+011658\+011659\+0116C0\+0116C1\+0116C2\+0116C3\+0116C4\+0116C5\+0116C6\+0116C7\+0116C8\+0116C9' ||
      U&'\+0116D0\+0116D1\+0116D2\+0116D3\+0116D4\+0116D5\+0116D6\+0116D7\+0116D8\+0116D9\+0116DA\+0116DB\+0116DC\+0116DD\+0116DE\+0116DF\+0116E0\+0116E1\+0116E2\+0116E3' ||
      U&'\+011730\+011731\+011732\+011733\+011734\+011735\+011736\+011737\+011738\+011739\+0118E0\+0118E1\+0118E2\+0118E3\+0118E4\+0118E5\+0118E6\+0118E7\+0118E8\+0118E9' ||
      U&'\+011950\+011951\+011952\+011953\+011954\+011955\+011956\+011957\+011958\+011959\+011BF0\+011BF1\+011BF2\+011BF3\+011BF4\+011BF5\+011BF6\+011BF7\+011BF8\+011BF9' ||
      U&'\+011C50\+011C51\+011C52\+011C53\+011C54\+011C55\+011C56\+011C57\+011C58\+011C59\+011D50\+011D51\+011D52\+011D53\+011D54\+011D55\+011D56\+011D57\+011D58\+011D59' ||
      U&'\+011DA0\+011DA1\+011DA2\+011DA3\+011DA4\+011DA5\+011DA6\+011DA7\+011DA8\+011DA9\+011DE0\+011DE1\+011DE2\+011DE3\+011DE4\+011DE5\+011DE6\+011DE7\+011DE8\+011DE9' ||
      U&'\+011F50\+011F51\+011F52\+011F53\+011F54\+011F55\+011F56\+011F57\+011F58\+011F59\+016130\+016131\+016132\+016133\+016134\+016135\+016136\+016137\+016138\+016139' ||
      U&'\+016A60\+016A61\+016A62\+016A63\+016A64\+016A65\+016A66\+016A67\+016A68\+016A69\+016AC0\+016AC1\+016AC2\+016AC3\+016AC4\+016AC5\+016AC6\+016AC7\+016AC8\+016AC9' ||
      U&'\+016B50\+016B51\+016B52\+016B53\+016B54\+016B55\+016B56\+016B57\+016B58\+016B59\+016D70\+016D71\+016D72\+016D73\+016D74\+016D75\+016D76\+016D77\+016D78\+016D79' ||
      U&'\+01CCF0\+01CCF1\+01CCF2\+01CCF3\+01CCF4\+01CCF5\+01CCF6\+01CCF7\+01CCF8\+01CCF9\+01D7CE\+01D7CF\+01D7D0\+01D7D1\+01D7D2\+01D7D3\+01D7D4\+01D7D5\+01D7D6\+01D7D7' ||
      U&'\+01D7D8\+01D7D9\+01D7DA\+01D7DB\+01D7DC\+01D7DD\+01D7DE\+01D7DF\+01D7E0\+01D7E1\+01D7E2\+01D7E3\+01D7E4\+01D7E5\+01D7E6\+01D7E7\+01D7E8\+01D7E9\+01D7EA\+01D7EB' ||
      U&'\+01D7EC\+01D7ED\+01D7EE\+01D7EF\+01D7F0\+01D7F1\+01D7F2\+01D7F3\+01D7F4\+01D7F5\+01D7F6\+01D7F7\+01D7F8\+01D7F9\+01D7FA\+01D7FB\+01D7FC\+01D7FD\+01D7FE\+01D7FF' ||
      U&'\+01E140\+01E141\+01E142\+01E143\+01E144\+01E145\+01E146\+01E147\+01E148\+01E149\+01E2F0\+01E2F1\+01E2F2\+01E2F3\+01E2F4\+01E2F5\+01E2F6\+01E2F7\+01E2F8\+01E2F9' ||
      U&'\+01E4F0\+01E4F1\+01E4F2\+01E4F3\+01E4F4\+01E4F5\+01E4F6\+01E4F7\+01E4F8\+01E4F9\+01E5F1\+01E5F2\+01E5F3\+01E5F4\+01E5F5\+01E5F6\+01E5F7\+01E5F8\+01E5F9\+01E5FA' ||
      U&'\+01E950\+01E951\+01E952\+01E953\+01E954\+01E955\+01E956\+01E957\+01E958\+01E959\+01FBF0\+01FBF1\+01FBF2\+01FBF3\+01FBF4\+01FBF5\+01FBF6\+01FBF7\+01FBF8\+01FBF9',
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789' ||
      '01234567890123456789')
    else p_text
  end;
$$;
revoke execute on function private.ascii_digits(text) from public, anon, authenticated, service_role;

create or replace function private.sensitive_kind(p_text text) returns text
language sql immutable strict parallel safe set search_path = ''
as $$
  select case
    when exists (
      select 1 from regexp_matches(t.v, '(?<![0-9-])[0-9]{3}[- ][0-9]{2}[- ][0-9]{4}(?![0-9-])', 'g') as m
      where translate(m[1], '- ', '') ~ '^(?:(?!000|666|9)[0-9]{3}(?!00)[0-9]{2}(?!0000)[0-9]{4}|9[0-9]{2}(?:5[0-9]|6[0-5]|7[0-9]|8[0-8]|9[0-2]|9[4-9])[0-9]{4})$'
    ) or exists (
      select 1
      from regexp_matches(t.v, '(?<![a-z])(?:ssn|ss#|social security|soc\.? ?sec\.?)(?: number| no\.?| #)?[ :#.=-]{0,3}([0-9]{9})(?![0-9])', 'gi') as m
      where m[1] ~ '^(?:(?!000|666|9)[0-9]{3}(?!00)[0-9]{2}(?!0000)[0-9]{4}|9[0-9]{2}(?:5[0-9]|6[0-5]|7[0-9]|8[0-8]|9[0-2]|9[4-9])[0-9]{4})$'
    ) then 'ssn'
    when exists (
      select 1
      from regexp_matches(
        regexp_replace(t.v, '(?<![0-9/])[0-9]{1,2}/(?:[0-9]{1,2}/)?[0-9]{2}(?:[0-9]{2})?(?![0-9/])', '#', 'g'),
        '([+]?)([0-9](?:[ -]?[0-9])*)', 'g') as m
      where m[1] = ''
        and translate(m[2], '- ', '') ~ '^(?:4(?:[0-9]{15}|[0-9]{18})|(?:5[1-5][0-9][0-9]|222[1-9]|22[3-9][0-9]|2[3-6][0-9][0-9]|27[01][0-9]|2720)[0-9]{12}|3[47][0-9]{13}|3(?:0[0-5]|[689][0-9])[0-9]{11,16}|(?:6011|6[245][0-9][0-9]|35(?:2[89]|[3-8][0-9]))[0-9]{12,15})$'
        and private.luhn(translate(m[2], '- ', ''))
    ) then 'card'
  end
  from (select translate(private.ascii_digits(p_text), chr(160) || chr(8199) || chr(8239), '   ')) as t (v);
$$;

revoke execute on function private.sensitive_kind(text) from public, anon, authenticated, service_role;

create or replace function private.mask_sensitive(p_text text) returns text
language plpgsql immutable strict parallel safe set search_path = ''
as $$
declare
  -- an SSN SSA issues or an ITIN; a card number of a length its network issues (as in private.sensitive_kind)
  c_issued constant text := '^(?:(?!000|666|9)[0-9]{3}(?!00)[0-9]{2}(?!0000)[0-9]{4}|9[0-9]{2}(?:5[0-9]|6[0-5]|7[0-9]|8[0-8]|9[0-2]|9[4-9])[0-9]{4})$';
  c_card constant text := '^(?:4(?:[0-9]{15}|[0-9]{18})|(?:5[1-5][0-9][0-9]|222[1-9]|22[3-9][0-9]|2[3-6][0-9][0-9]|27[01][0-9]|2720)[0-9]{12}|3[47][0-9]{13}|3(?:0[0-5]|[689][0-9])[0-9]{11,16}|(?:6011|6[245][0-9][0-9]|35(?:2[89]|[3-8][0-9]))[0-9]{12,15})$';
  c_sp constant text := ' ' || chr(160) || chr(8199) || chr(8239);  -- a space or a no-break space
  c_mask constant text := '[number removed]';
  v text := private.ascii_digits(p_text);  -- every script's digits as 0-9 (C119): the patterns below read 0-9 only
begin
  if private.sensitive_kind(p_text) is null then
    return p_text;
  end if;
  if strpos(p_text, chr(1)) > 0 or strpos(p_text, chr(2)) > 0 then  -- the markers below; never in a real message
    return regexp_replace(v, '[0-9]', '#', 'g');
  end if;
  -- SSNs, dashed or spaced
  select string_agg(case when t.i % 2 = 0 and translate(t.part, '-' || c_sp, '') ~ c_issued then c_mask else t.part end, '' order by t.i)
  into v
  from private.regexp_tokens(v, '()((?<![0-9-])[0-9]{3}[-' || c_sp || '][0-9]{2}[-' || c_sp || '][0-9]{4}(?![0-9-]))', 'g') t;
  -- nine digits right after an SSN label
  select string_agg(case when t.i % 2 = 0 and t.part ~ c_issued then c_mask else t.part end, '' order by t.i)
  into v
  from private.regexp_tokens(v, '((?<![a-z])(?:ssn|ss#|social[' || c_sp || ']security|soc\.?[' || c_sp || ']?sec\.?)(?:[' || c_sp
                                || ']number|[' || c_sp || ']no\.?|[' || c_sp || ']#)?[' || c_sp || ':#.=-]{0,3})([0-9]{9})(?![0-9])', 'gi') t;
  -- a slashed date (an expiry) is set apart, so a card written next to one is a run of its own
  v := regexp_replace(v, '(?<![0-9/])[0-9]{1,2}/(?:[0-9]{1,2}/)?[0-9]{2}(?:[0-9]{2})?(?![0-9/])', chr(2) || '\&' || chr(2), 'g');
  select string_agg(case when t.i % 2 = 0 and right(t.before, 1) is distinct from '+' and translate(t.part, '-' || c_sp, '') ~ c_card
                              and private.luhn(translate(t.part, '-' || c_sp, '')) then c_mask else t.part end, '' order by t.i)
  into v
  from private.regexp_tokens(v, '([+]?)([0-9](?:[' || c_sp || '-]?[0-9])*)', 'g') t;
  v := replace(v, chr(2), '');
  if private.sensitive_kind(v) is not null then
    return regexp_replace(v, '[0-9]', '#', 'g');
  end if;
  return v;
end;
$$;
revoke execute on function private.mask_sensitive(text) from public, anon, authenticated, service_role;

create or replace function private.redact_text(p_text text) returns text
language sql immutable strict parallel safe set search_path = ''
as $$
  select private.mask_sensitive(
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(p_text,
      'https?://\S*/d/[A-Za-z0-9_-]{43}', '[document link]', 'gi'),
      'https?://\S*/p/[A-Za-z0-9_-]{43}', '[proposal link]', 'gi'),
      'https?://\S*/s/[A-Za-z0-9_-]{43}', '[signing link]', 'gi'),
      'https?://\S*/i/[A-Za-z0-9_-]{43}', '[invoice link]', 'gi'),
      'https?://\S*/e/[A-Za-z0-9_-]{43}', '[estimate link]', 'gi'),
      '[^[:space:]/]*(?:/|%(?:25)*2f)d(?:/|%(?:25)*2f)[A-Za-z0-9_-]{43}', '[document link]', 'gi'),
      '[^[:space:]/]*(?:/|%(?:25)*2f)p(?:/|%(?:25)*2f)[A-Za-z0-9_-]{43}', '[proposal link]', 'gi'),
      '[^[:space:]/]*(?:/|%(?:25)*2f)s(?:/|%(?:25)*2f)[A-Za-z0-9_-]{43}', '[signing link]', 'gi'),
      '[^[:space:]/]*(?:/|%(?:25)*2f)i(?:/|%(?:25)*2f)[A-Za-z0-9_-]{43}', '[invoice link]', 'gi'),
      '[^[:space:]/]*(?:/|%(?:25)*2f)e(?:/|%(?:25)*2f)[A-Za-z0-9_-]{43}', '[estimate link]', 'gi'),
      'https?://\S*/u/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[unsubscribe link]', 'gi'),
      'https?://\S*/r/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[review link]', 'gi'),
      '[^[:space:]/]*(?:/|%(?:25)*2f)u(?:/|%(?:25)*2f)[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[unsubscribe link]', 'gi'),
      '[^[:space:]/]*(?:/|%(?:25)*2f)r(?:/|%(?:25)*2f)[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}', '[review link]', 'gi'));
$$;
revoke execute on function private.redact_text(text) from public, anon, authenticated, service_role;

create or replace function private.redact_json(p_value jsonb) returns jsonb
language plpgsql immutable parallel safe set search_path = ''
as $$
begin
  if private.sensitive_kind(p_value::text) is null
     and p_value::text !~* '(?:/|%(?:25)*2f)(?:[dpsie](?:/|%(?:25)*2f)[A-Za-z0-9_-]{43}|[ur](?:/|%(?:25)*2f)[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43})' then
    return p_value;
  end if;
  return case jsonb_typeof(p_value)
    when 'string' then to_jsonb(private.redact_text(p_value #>> '{}'))
    when 'object' then (select coalesce(jsonb_object_agg(x.k, private.redact_json(x.v)), '{}'::jsonb) from jsonb_each(p_value) as x (k, v))
    when 'array' then (select coalesce(jsonb_agg(private.redact_json(x.v) order by x.i), '[]'::jsonb)
                       from jsonb_array_elements(p_value) with ordinality as x (v, i))
    else p_value
  end;
end;
$$;
revoke execute on function private.redact_json(jsonb) from public, anon, authenticated, service_role;
