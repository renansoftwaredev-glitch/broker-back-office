-- Task RXd-4 (spec rx-receptionist-spec.md revision 2.2, §2 row F2, §5 item 10, §17): "Bring your own number", the porting checklist under
-- Settings, Phone numbers. A person on the team files the port [A]; the checklist tracks it with the account holder. Calls forward here
-- first (backup mode works with forwarding), so a port is never needed to go live. Only adds (§15.8); touches no shared function.
--  * public.number_port_steps: one row per step of a number being brought (client, number in E.164, step), done or not, who marked it and
--    when, and one short note. Members read their accessible clients' rows; only these definers write it (no write grant to any API role,
--    the service role included). No foreign key on done_by and updated_by, as calls.placed_by.
--  * Never stored: the carrier's account PIN or transfer PIN, a tax id, a card or bank number. The screen says they go to the person filing
--    the port, in the carrier's own form, and every note is stored masked (private.number_port_note: hidden characters dropped, Unicode
--    compatibility forms folded, dingbat digits read as digits, one line, every script's digits read as 0-9, private.mask_sensitive, then any
--    run of 4 or more digits with up to 5 non-letter, non-digit characters between each is "[number removed]" [A], then cut to 300
--    characters). A trigger masks every write, whoever writes it, with the newest mask (fix round 1, I1, EN553; fix round 2, R1, R2, R4, EN557).
--  * number_port_start and number_port_step_set (members, aal2; owners and admins of the client, CR007 otherwise): never for a funding or
--    credit-repair client, which texts and calls through another system (PN002); a client in Deleted is no member's (EN100, 42501). The
--    cancel step stays locked until test calls pass (PN003), and test calls are not undone while the cancel step is done (PN004).
-- Grants restated; search_path '' everywhere; no overloads.

-- ---------------------------------------------------------------- the note mask (no API role)

-- A note as it is stored: Unicode's default-ignorable characters dropped (the soft hyphen, the combining grapheme joiner, zero-width and
-- direction marks, word joiners and invisible operators, the Hangul fillers, which are blank letters no gap would close over, the Khmer
-- inherent vowels, Mongolian and other variation selectors, the byte-order mark, shorthand format controls, musical format controls, tags;
-- fix round 2, R1); then Unicode compatibility forms folded (NFKC: superscript, circled and fullwidth digits, the fullwidth hyphen, odd
-- spaces); odd spaces and the dash family made plain, and the dingbat and double-circled digits NFKC leaves alone read as digits (each as
-- its last digit, ten and twenty as 0 [A]; fix round 2, R2); one line, trimmed; every script's digits read as 0-9; SSNs and card numbers
-- masked as everywhere (mask_sensitive); then any run of 4 or more digits with up to 5 non-letter, non-digit characters between each
-- (spaces, dots, dashes, commas, slashes, underscores, combining marks, blank braille) masked (a PIN, a tax id, an account number; a phone
-- number's last part, a slashed date or a time like 10:30 too [A]); then cut to 300 characters (after the mask, so a cut never leaves part
-- of a number). Null when blank. The default-ignorable characters go before NFKC, not after: dropping one after it can leave a letter and
-- its accent apart, which a second NFKC joins (fix round 1). NFKC makes none of them, so the mask is its own fixed point.
-- ponytail: a pattern mask; numbers in words ("four eight two one"), archaic numerals (Ethiopic, Kharoshthi, counting rods) and 6 or more
-- characters between every digit pass. A person reads the note; the screen says what never goes here.
create function private.number_port_note(p_note text) returns text
language sql immutable strict parallel safe set search_path = ''
as $$
  select nullif(btrim(left(regexp_replace(
           private.mask_sensitive(private.ascii_digits(regexp_replace(
             translate(normalize(regexp_replace(p_note, '[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufff8\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0000-\U000e0fff]', '', 'g'), NFKC),
                       E'\u00a0\u2007\u202f\u2010\u2011\u2012\u2013\u2014\u2015\u2212'
                         || E'\u2776\u2777\u2778\u2779\u277a\u277b\u277c\u277d\u277e\u277f\u2780\u2781\u2782\u2783\u2784\u2785\u2786\u2787\u2788\u2789\u278a\u278b\u278c\u278d\u278e\u278f\u2790\u2791\u2792\u2793'
                         || E'\u24f5\u24f6\u24f7\u24f8\u24f9\u24fa\u24fb\u24fc\u24fd\u24fe\u24ff\u24eb\u24ec\u24ed\u24ee\u24ef\u24f0\u24f1\u24f2\u24f3\u24f4',
                       '   -------' || '123456789012345678901234567890123456789001234567890'),
             '[[:space:][:cntrl:]]+', ' ', 'g'))),
           '[0-9](?:[^[:alnum:]]{0,5}[0-9]){3,}', '[number removed]', 'g'), 300)), '')
$$;
revoke execute on function private.number_port_note(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the table

create table public.number_port_steps (
  client_id bigint not null references public.clients (id) on delete cascade,
  number text not null check (number ~ '^\+[1-9][0-9]{7,14}$'),
  -- the steps
  step text not null check (step in ('forwarding', 'carrier', 'bill_details', 'bill', 'pin', 'authorization', 'filed', 'port_date', 'test_calls', 'cancel')),
  done_at timestamptz,
  done_by uuid,
  note text, -- stored masked: number_port_steps_mask (below) masks every write
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (client_id, number, step),
  check ((done_at is null) = (done_by is null))
);
comment on table public.number_port_steps is
  'Task RXd-4: the porting checklist, one row per step of a number being brought. Notes stored masked. Written by its definers only.';
create trigger set_updated_at before update on public.number_port_steps for each row execute function private.set_updated_at();

-- Fix round 2, R4 (EN557): every write's note is masked here, whoever writes it, with the newest mask (a kept note too). It replaces round
-- 1's check, which tied every stored row to the bodies of mask_sensitive and ascii_digits: re-created later, they could have failed every
-- update of a row, and a restore. A definer, so a writer the mask is not granted to is masked, not refused.
create function private.number_port_steps_mask() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.note := private.number_port_note(new.note);
  return new;
end;
$$;
revoke execute on function private.number_port_steps_mask() from public, anon, authenticated, service_role;
create trigger number_port_steps_mask before insert or update on public.number_port_steps
  for each row execute function private.number_port_steps_mask();

alter table public.number_port_steps enable row level security;
revoke all on public.number_port_steps from anon, authenticated, service_role;
grant select on public.number_port_steps to authenticated;
grant select on public.number_port_steps to service_role; -- only definers write it
create policy number_port_steps_select on public.number_port_steps for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- the people's functions

-- Starts the checklist for a number (E.164): its ten steps, none done. Starting it again changes nothing.
create function public.number_port_start(p_client_id bigint, p_number text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_client_admin(p_client_id);
  if private.status_only_sms(p_client_id) then
    raise exception 'Bringing a number isn''t available for this kind of business.' using errcode = 'PN002';
  end if;
  if p_number is null or p_number !~ '^\+[1-9][0-9]{7,14}$' then
    raise exception 'not a phone number' using errcode = '22023';
  end if;
  insert into public.number_port_steps (client_id, number, step, updated_by)
  select p_client_id, p_number, s.step, auth.uid()
  -- the steps
  from unnest(array['forwarding', 'carrier', 'bill_details', 'bill', 'pin', 'authorization', 'filed', 'port_date', 'test_calls', 'cancel']) s (step)
  on conflict do nothing;
end;
$$;

-- Marks a step done or not done (p_done) and sets its note (p_note, stored masked by the table's trigger; empty or blank clears it). No done
-- (null) keeps the stored mark, with who and when, and no note (null) keeps the stored note, so a toggle or a note saved from a page loaded
-- earlier never reverts another admin's change (fix round 1, M2, EN553; fix round 2, R3, EN557). Marking a done step done again keeps who
-- marked it and when. The cancel step stays locked until test calls pass (PN003); test calls are not undone while it is done (PN004).
create function public.number_port_step_set(p_client_id bigint, p_number text, p_step text, p_done boolean, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_tested boolean;
  v_cancelled boolean;
begin
  perform private.require_client_admin(p_client_id);
  if private.status_only_sms(p_client_id) then
    raise exception 'Bringing a number isn''t available for this kind of business.' using errcode = 'PN002';
  end if;
  if char_length(p_note) > 300 then
    raise exception 'a note is at most 300 characters' using errcode = '22023';
  end if;
  -- the checklist's rows locked, so the cancel lock reads a test calls step no one is changing (no rows: both null, and the update below finds
  -- nothing, PN001)
  perform 1 from public.number_port_steps s where s.client_id = p_client_id and s.number = p_number for update;
  select bool_or(s.step = 'test_calls' and s.done_at is not null), bool_or(s.step = 'cancel' and s.done_at is not null)
  into v_tested, v_cancelled
  from public.number_port_steps s where s.client_id = p_client_id and s.number = p_number;
  if p_done and p_step = 'cancel' and not v_tested then
    raise exception 'test calls first' using errcode = 'PN003';
  end if;
  if not p_done and p_step = 'test_calls' and v_cancelled then
    raise exception 'the cancel step first' using errcode = 'PN004';
  end if;
  update public.number_port_steps s set
    done_at = case when p_done is null then s.done_at when not p_done then null else coalesce(s.done_at, now()) end,
    done_by = case when p_done is null then s.done_by when not p_done then null when s.done_at is null then auth.uid() else s.done_by end,
    note = coalesce(p_note, s.note),
    updated_by = auth.uid()
  where s.client_id = p_client_id and s.number = p_number and s.step = p_step;
  if not found then
    raise exception 'step not found' using errcode = 'PN001';
  end if;
end;
$$;

revoke execute on function public.number_port_start(bigint, text) from public, anon, authenticated, service_role;
revoke execute on function public.number_port_step_set(bigint, text, text, boolean, text) from public, anon, authenticated, service_role;
grant execute on function public.number_port_start(bigint, text) to authenticated;
grant execute on function public.number_port_step_set(bigint, text, text, boolean, text) to authenticated;
