-- Task ES-2b fix round 1 (ruling EN1019). Two functions made again from their newest bodies (20261123170100, 20261123170000), grants as before:
--
--   public.signing_template_save  SG022's words only for those who may save the template (owners and admins of its client, security M3,
--                                 read through public.client_powers): anyone else naming a revision gets 42501, as when they name none
--   public.signing_email_states   every look at the events is by the client too, so the events' (client_id, signer_id, at) index is used
--                                 (correctness 6); and a new last column, held_positions: the signers of the turn whose email has not gone,
--                                 so the Documents card names only them (correctness 5). A new column changes the return type: dropped and
--                                 made again.

CREATE OR REPLACE FUNCTION public.signing_template_save(p_client_id bigint, p_template_id bigint, p_name text, p_title text, p_document_id bigint, p_original_sha256 bytea, p_page_count integer, p_roles jsonb, p_expires_in_days integer, p_remind_every_days integer, p_fields jsonb, p_not_excluded boolean, p_content jsonb DEFAULT NULL::jsonb, p_logo bytea DEFAULT NULL::bytea, p_revision integer DEFAULT NULL::integer)
 RETURNS bigint
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_id bigint := p_template_id;
begin
  if p_not_excluded is not true then
    raise exception 'the exclusions are not confirmed' using errcode = 'SG006';
  end if;
  if jsonb_typeof(p_fields) is distinct from 'array' or jsonb_array_length(p_fields) not between 1 and 100 then
    raise exception 'one to 100 fields' using errcode = '22023';
  end if;
  if exists (select 1 from generate_series(1, case when jsonb_typeof(p_roles) = 'array' then jsonb_array_length(p_roles) else 0 end) g
             where not exists (select 1 from jsonb_array_elements(p_fields) e where (e ->> 'signer_position')::int = g and e ->> 'kind' = 'signature')) then
    raise exception 'Each signer needs at least one signature field.' using errcode = 'SG010';
  end if;
  if v_id is null then
    insert into public.signing_templates (client_id, name, title, document_id, original_sha256, page_count, roles, expires_in_days, remind_every_days)
    values (p_client_id, btrim(p_name), btrim(p_title), p_document_id, p_original_sha256, p_page_count, p_roles, p_expires_in_days, p_remind_every_days)
    returning id into v_id;
  else
    -- ES-2b: only the revision this save started from, when it names one (the row's lock settles two saves at once: the second finds none)
    update public.signing_templates t
    set name = btrim(p_name), title = btrim(p_title), document_id = p_document_id, original_sha256 = p_original_sha256, page_count = p_page_count,
        roles = p_roles, expires_in_days = p_expires_in_days, remind_every_days = p_remind_every_days,
        version = t.version + case when (t.document_id, t.original_sha256) is distinct from (p_document_id, p_original_sha256) then 1 else 0 end,
        revision = t.revision + 1
    where t.id = v_id and t.client_id = p_client_id and t.archived_at is null and (p_revision is null or t.revision = p_revision);
    if not found then
      -- another save since is refused in words, and nothing this one carried is written; fix round 1 (M3): the words only for those who may
      -- save it (row-level security let anyone else's update find no row); through client_powers, a definer, since a member has no use of
      -- the private schema
      if p_revision is not null and coalesce((select p.admin from public.client_powers(p_client_id) p), false)
         and exists (select 1 from public.signing_templates t where t.id = v_id and t.client_id = p_client_id and t.archived_at is null) then
        raise exception 'This template was saved in another tab or by someone else since you opened it.' using errcode = 'SG022';
      end if;
      raise exception 'template not found' using errcode = '42501';
    end if;
    delete from public.signing_fields f where f.template_id = v_id and f.client_id = p_client_id;
  end if;
  insert into public.signing_fields (client_id, template_id, signer_position, kind, page, x, y, w, h, required, label, prefill, options) -- ES-2a (item 10): the options
  select p_client_id, v_id, (e ->> 'signer_position')::smallint, e ->> 'kind', (e ->> 'page')::int, (e ->> 'x')::numeric(6, 5), (e ->> 'y')::numeric(6, 5),
         (e ->> 'w')::numeric(6, 5), (e ->> 'h')::numeric(6, 5), coalesce((e ->> 'required')::boolean, true), nullif(btrim(e ->> 'label'), ''), e ->> 'prefill',
         case when e ->> 'kind' in ('dropdown', 'radio') then e -> 'options' end
  from jsonb_array_elements(p_fields) with ordinality as x (e, n)
  order by x.n;
  -- Task 88: the written content, or none (an uploaded PDF)
  if p_content is null then
    delete from public.signing_template_contents c where c.template_id = v_id and c.client_id = p_client_id;
  else
    insert into public.signing_template_contents (client_id, template_id, content, logo)
    values (p_client_id, v_id, p_content, p_logo)
    on conflict (template_id) do update set content = excluded.content, logo = excluded.logo;
    -- fix round 1 (I3): the file is a written one, kept out of the saved contracts
    insert into public.signing_written_files (client_id, document_id) values (p_client_id, p_document_id) on conflict (document_id) do nothing;
  end if;
  return v_id;
end;
$function$;

drop function public.signing_email_states(bigint, bigint[]);

CREATE FUNCTION public.signing_email_states(p_client_id bigint, p_request_ids bigint[])
 RETURNS TABLE(request_id bigint, emailed boolean, last_kind text, last_code text, last_decision text, held_positions integer[])
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  -- ES-2b: of a group signing at the same time, the one whose email has not gone speaks for the request; fix round 1: and every one of the
  -- turn whose email has not gone is named
  select distinct on (y.request_id) y.request_id, y.emailed, y.kind, y.code, y.decision,
         coalesce(array_agg(y.position::int) filter (where not y.emailed and y.status <> 'signed')
                  over (partition by y.request_id order by y.position rows between unbounded preceding and unbounded following), '{}')
  from (select s.request_id, s.status, s.position,
               exists (select 1 from public.signing_events e where e.client_id = s.client_id and e.signer_id = s.id and e.kind = 'email_sent' and e.at >= l.at) as emailed,
               last.kind, last.detail ->> 'code' as code, last.detail ->> 'decision' as decision
        from public.signing_signers s
        cross join lateral (select max(e.at) as at from public.signing_events e where e.client_id = s.client_id and e.signer_id = s.id and e.kind in ('sent', 'link_sent')) l
        left join lateral (select e.kind, e.detail from public.signing_events e
                           where e.client_id = s.client_id and e.signer_id = s.id and e.kind in ('email_sent', 'email_blocked', 'email_unknown') and e.at >= l.at
                           order by e.at desc, e.id desc limit 1) last on true
        where s.client_id = p_client_id and s.request_id = any (p_request_ids[1:500]) and s.status <> 'waiting') y
  order by y.request_id, y.status = 'signed', y.emailed, y.position;
$function$;

revoke execute on function public.signing_email_states(bigint, bigint[]) from public, anon;
grant execute on function public.signing_email_states(bigint, bigint[]) to authenticated;
