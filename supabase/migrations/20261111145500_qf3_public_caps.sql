-- QF-3 SL4 (QA-2 findings-leaks.md): a stranger could close a business's online application form for a day: the per-client cap
-- (200 a day) counted every try, refused ones included, so 200 junk posts from 40 addresses showed every real applicant "Too many tries".
-- The booking page's partial-lead cap (50 a day per calendar) could be used up the same way (the same phone again and again counted).
-- Now each per-address cap counts every try, as before (5 an hour on the form, 20 an hour for partial leads), and each per-client or
-- per-calendar cap counts only what was saved: the form's saved applications (funding_intake_submit's 'funding.intake' audit row from
-- the form, new or on file) and the calendar's partial leads saved (private.booking_leads touched today). The numbers are unchanged.
-- Renan's settings 6 (Vercel Firewall and Bot Protection on /apply/* and /b/*) stay the guard against volume.

-- As in 20261107135809_funding_f1_intake.sql; new: the per-client cap counts saved applications.
create or replace function public.funding_intake_take(p_client text, p_ip text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint := (private.funding_intake_client(p_client)).id;
  v_ip bytea := sha256(convert_to(coalesce(left(nullif(btrim(p_ip), ''), 100), 'unknown'), 'UTF8'));
begin
  if v_client is null then
    return 'gone';
  end if;
  delete from private.funding_intake_hits h where h.client_id = v_client and h.at < now() - interval '1 day';
  if (select count(*) from private.funding_intake_hits h where h.client_id = v_client and h.ip_hash = v_ip and h.at > now() - interval '1 hour') >= 5 then
    return 'ip';
  end if;
  if (select count(*) from public.audit_log a
      where a.client_id = v_client and a.action = 'funding.intake' and a.after ->> 'source' = 'form' and a.created_at > now() - interval '1 day') >= 200 then
    return 'client';
  end if;
  insert into private.funding_intake_hits (client_id, ip_hash) values (v_client, v_ip);
  return null;
end;
$$;

-- As in 20261025001057_booking_after.sql; new: the calendar's partial-lead cap counts the leads saved today.
create or replace function private.booking_take(c public.calendars, p_kind text, p_ip text) returns text
language plpgsql set search_path = ''
as $$
declare
  v_ip bytea := sha256(convert_to(coalesce(left(nullif(btrim(p_ip), ''), 100), 'unknown'), 'UTF8'));
begin
  if (select count(*) from private.booking_hits h where h.ip_hash = v_ip and h.kind = p_kind and h.at > now() - interval '1 hour')
     >= (case p_kind when 'lead' then 20 else 10 end) then
    return 'ip';
  end if;
  if (p_kind = 'book' and private.booking_page_full(c))
     or (p_kind = 'lead' and (select count(*) from private.booking_leads l
                              where l.calendar_id = c.id and l.at > now() - interval '1 day') >= 50) then
    return 'calendar';
  end if;
  insert into private.booking_hits (client_id, calendar_id, kind, ip_hash) values (c.client_id, c.id, p_kind, v_ip);
  return null;
end;
$$;
revoke execute on function private.booking_take(public.calendars, text, text) from public, anon, authenticated, service_role;
