-- QF-3 fix round 1 (task-qf3-review.md; ruling EN786).
--
-- I2 (SA5's insert side): members inserted any clients column, so an owner or admin could still create a client on any pack, with none of
-- its content (POST /rest/v1/clients {"pack_key": ...}). Members now insert only agency_id, name and timezone, the columns
-- create_client_with_pack writes; defaults and triggers fill the rest. The service role keeps every column.
--
-- Minor 2: two agencies inviting the same new person at the same instant could both pass add_agency_member's one-agency check. A unique
-- index on agency_members (user_id) cannot hold: the e2e helpers addToSingleAgency (demo-badge.spec.ts) and seedAgencyWhereStaff
-- (hq.spec.ts), and query_speed.test.sql's fixtures, put one user in two agencies on purpose (the app's "more than one agency" notices are
-- tested that way). So add_agency_member takes a transaction lock on the invited person first.
--
-- Minor 3: vault_open decides "inside" by membership (client_ids_of the token's user), so a member's password-only or signed-out try
-- leaves its NO_ACCESS row; outsiders stay unlogged.
--
-- Minor 7: client_pack_mark acts only for the apply_pack call installing that pack and version (a transaction-local mark apply_pack sets).
--
-- Minor 9: vault_value_review_decide's refusal fits C490: "Enter a code from your authenticator app first."

revoke insert on public.clients from authenticated;
grant insert (agency_id, name, timezone) on public.clients to authenticated;

-- As in 20261111145400_qf3_one_agency.sql; new: the lock on the invited person.
create or replace function public.add_agency_member(p_agency_id bigint, p_user_id uuid, p_role text, p_client_ids bigint[], p_actor uuid)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor_role text;
  v_member_id bigint;
begin
  if p_actor is not null then
    select m.role into v_actor_role from public.agency_members m where m.agency_id = p_agency_id and m.user_id = p_actor;
    if v_actor_role is null or v_actor_role not in ('owner', 'admin') then
      raise exception 'Only owners and admins can do this.' using errcode = 'CR007';
    end if;
    if p_role = 'owner' and v_actor_role <> 'owner' then
      raise exception 'Only an owner can give, change or remove the owner role.' using errcode = 'CR012';
    end if;
  end if;
  if p_role is null or p_role not in ('owner', 'admin', 'staff') then
    raise exception 'unknown role' using errcode = '22023';
  end if;
  if p_role <> 'staff' and cardinality(coalesce(p_client_ids, '{}')) > 0 then
    raise exception 'owners and admins reach every client; they are not assigned' using errcode = '22023';
  end if;
  -- one agency per account (SA1); the caller's words never say so, so an invite tells nobody whether an account exists. Fix round 1
  -- (Minor 2): two invites of the same person at the same instant run in turn, so the second sees the first's membership
  perform pg_advisory_xact_lock(hashtextextended('agency_member:' || p_user_id::text, 0));
  if exists (select 1 from public.agency_members m where m.user_id = p_user_id and m.agency_id <> p_agency_id) then
    raise exception 'This person belongs to another agency.' using errcode = 'CR041';
  end if;

  insert into public.agency_members (agency_id, user_id, role) values (p_agency_id, p_user_id, p_role)
  returning id into v_member_id;
  perform private.replace_assignments(p_agency_id, p_user_id, p_client_ids);

  perform private.audit(p_agency_id, null, 'member.invited', 'agency_members', v_member_id::text, null,
    jsonb_build_object('user_id', p_user_id, 'role', p_role, 'client_ids', private.member_client_ids(p_agency_id, p_user_id)),
    p_actor);
  return v_member_id;
end;
$$;

-- As in 20261111145100_qf3_vault_open.sql; new: "inside" by membership.
create or replace function public.vault_open(p_kind text, p_id bigint, p_reason text, p_reason_text text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_contact_id bigint;
  v_class text;
  v_path text;
  v_disposed boolean;
  v_status text;
  v_secret private.vault_secrets;
  v_reason text := case when p_reason in ('review', 'submission', 'client_request', 'other') then p_reason end;
  v_text text := nullif(btrim(p_reason_text), '');
  v_text_ok boolean;
  v_refusal text;
begin
  if p_kind = 'document' then
    select d.client_id, d.contact_id, d.class, d.storage_path, d.status = 'disposed', d.status
      into v_client_id, v_contact_id, v_class, v_path, v_disposed, v_status
    from public.vault_documents d where d.id = p_id;
    select * into v_secret from private.vault_secrets s where s.document_id = p_id;
  elsif p_kind = 'value' then
    select v.client_id, v.contact_id, v.kind, v.disposed_at is not null
      into v_client_id, v_contact_id, v_class, v_disposed
    from public.vault_values v where v.id = p_id;
    select * into v_secret from private.vault_secrets s where s.value_id = p_id;
  end if;
  -- SA3: an unknown item, or a client outside the caller's own agency work, is the same NO_ACCESS, and nothing goes into that client's
  -- log. Fix round 1 (Minor 3): "inside" is membership (client_ids_of the token's user, whatever the token's state), so a member's
  -- password-only or signed-out try is still logged in their own agency's log; the vault grant counts as inside too
  if v_client_id is null
     or (v_client_id not in (select private.client_ids_of((select auth.uid()))) and v_client_id not in (select private.vault_client_ids())) then
    return jsonb_build_object('ok', false, 'code', 'NO_ACCESS');
  end if;

  v_text_ok := v_text is null or (char_length(v_text) <= 200 and private.sensitive_kind(v_text) is null);
  v_refusal := case
    when v_client_id not in (select private.vault_client_ids()) then 'NO_ACCESS'
    when v_reason is null or not v_text_ok or (v_reason = 'other' and v_text is null) then 'REASON'
    when not private.mfa_fresh() then 'STEP_UP'
    when v_disposed or v_secret.id is null then 'DISPOSED'
    when v_status <> 'stored' then 'PENDING' -- documents only: a value has no status (null)
  end;

  -- SA3: the cap. ponytail: counted without a lock, so refusals at the same instant can pass it by a few; a lock per user if that matters.
  if v_refusal is not null
     and (select count(*) from public.vault_access_log l
          where l.user_id = (select auth.uid()) and l.action = 'failed_attempt' and l.created_at > now() - interval '1 hour') >= 20 then
    return jsonb_build_object('ok', false, 'code', 'TOO_MANY');
  end if;

  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action, reason, reason_text, refusal)
  values (v_client_id, (select auth.uid()), p_kind, p_id,
          case when v_refusal is not null then 'failed_attempt' when p_kind = 'document' then 'download' else 'reveal' end,
          case when v_refusal is distinct from 'NO_ACCESS' then v_reason end,
          case when v_refusal is distinct from 'NO_ACCESS' and v_text_ok then v_text end,
          v_refusal);

  if v_refusal is not null then
    return jsonb_build_object('ok', false, 'code', v_refusal);
  end if;
  if p_kind = 'document' then
    return jsonb_build_object('ok', true, 'storage_path', v_path, 'wrapped_key', encode(v_secret.wrapped_key, 'base64'),
                              'kek_version', v_secret.kek_version, 'class', v_class);
  end if;
  return jsonb_build_object('ok', true, 'ciphertext', encode(v_secret.ciphertext, 'base64'), 'wrapped_key', encode(v_secret.wrapped_key, 'base64'),
                            'kek_version', v_secret.kek_version, 'client_id', v_client_id, 'contact_id', v_contact_id, 'kind', v_class);
end;
$$;

-- As in 20261111145300_qf3_client_columns.sql; new: only the apply's own mark lets it act.
create or replace function public.client_pack_mark(p_client_id bigint, p_pack_key text, p_pack_version int) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_key text;
begin
  perform private.require_client_admin(p_client_id);
  -- fix round 1 (Minor 7): only the apply_pack call installing this very pack and version (it sets the mark in this transaction)
  if coalesce(current_setting('trifecta.applying_pack', true), '') is distinct from concat_ws(':', p_client_id, p_pack_key, p_pack_version) then
    raise exception 'A pack is set only by applying it.' using errcode = 'CR035';
  end if;
  select c.pack_key into v_key from public.clients c where c.id = p_client_id for update;
  if v_key is not null and v_key <> p_pack_key then
    raise exception 'client already uses pack %', v_key using errcode = 'CR035';
  end if;
  if not exists (select 1 from public.packs p where p.key = p_pack_key and p.version = p_pack_version) then
    raise exception 'pack not found' using errcode = '22023';
  end if;
  update public.clients c set pack_key = p_pack_key, pack_version = greatest(c.pack_version, p_pack_version) where c.id = p_client_id;
end;
$$;

-- As in 20261111145300_qf3_client_columns.sql; new: apply_pack marks its own call to client_pack_mark.
create or replace function public.apply_pack(p_client_id bigint, p_pack_key text, p_pack_version int) returns jsonb
language plpgsql set search_path = ''
as $function$
declare
  v_def jsonb;
  v_pack_key text;
  v_tags text[];
  v_new_tags text[];
  v_next_pipeline int;
  v_pipelines int;
  v_stages int;
  v_fields int;
  v_segments int;
  v_key text;
  v_name text;
  v_definition jsonb;
  v_workflow_id bigint;
  v_updated_at timestamptz;
  v_email text;
  v_sms text;
  v_needs text[];
begin
  -- Lock the client row so two applies on one client run one after the other (tag_options is read-modify-write).
  -- Row-level security hides other agencies' clients, and clients the caller has no MFA access to, from this select.
  select pack_key, tag_options into v_pack_key, v_tags from public.clients where id = p_client_id for update;
  if not found then
    raise exception 'client not found';
  end if;

  select definition into v_def from public.packs where key = p_pack_key and version = p_pack_version;
  if not found then
    raise exception 'pack not found';
  end if;

  if v_pack_key is not null and v_pack_key <> p_pack_key then
    raise exception 'client already uses pack %', v_pack_key;
  end if;

  -- Each insert numbers only the rows it adds (the where not exists), after the list's current maximum.
  -- jsonb_array_elements is strict: a pack without that list yields no rows.
  select coalesce(max(position) + 1, 0) into v_next_pipeline from public.pipelines where client_id = p_client_id;

  insert into public.pipelines (client_id, key, name, position)
  select p_client_id, p.value ->> 'key', p.value ->> 'name',
         v_next_pipeline + (row_number() over (order by p.ordinality))::int - 1
  from jsonb_array_elements(v_def -> 'pipelines') with ordinality p (value, ordinality)
  where not exists (
    select 1 from public.pipelines e where e.client_id = p_client_id and e.key = p.value ->> 'key')
  on conflict (client_id, key) do nothing;
  get diagnostics v_pipelines = row_count;

  -- The checklist is copied like every other column: only for the stages this apply adds (ruling 19).
  insert into public.pipeline_stages (client_id, pipeline_id, key, name, position, kind, checklist)
  select p_client_id, pl.id, s.value ->> 'key', s.value ->> 'name',
         coalesce(m.next_position, 0) + (row_number() over (partition by pl.id order by s.ordinality))::int - 1,
         s.value ->> 'kind',
         v_def #> array['checklists', p.value ->> 'key', s.value ->> 'key']
  from jsonb_array_elements(v_def -> 'pipelines') p (value)
  cross join lateral jsonb_array_elements(p.value -> 'stages') with ordinality s (value, ordinality)
  join public.pipelines pl on pl.client_id = p_client_id and pl.key = p.value ->> 'key'
  left join lateral (
    select max(e.position) + 1 as next_position from public.pipeline_stages e where e.pipeline_id = pl.id) m on true
  where not exists (
    select 1 from public.pipeline_stages e where e.pipeline_id = pl.id and e.key = s.value ->> 'key')
  on conflict (pipeline_id, key) do nothing;
  get diagnostics v_stages = row_count;

  -- Workflow templates the client has none of yet, each published as version 1 and left switched off (engine Task 17). Its version's
  -- needs are the providers a publish would record (EN63): the template's needs (neededConnectors, filled by loadAllPacks) through
  -- connectionProviders' rule, with the client's sending settings (none yet: Google for email, Twilio for texts).
  select ms.email_provider, ms.sms_provider into v_email, v_sms from public.messaging_settings ms where ms.client_id = p_client_id;
  for v_key, v_name, v_definition, v_needs in
    select t.key, t.value ->> 'name', t.value -> 'definition',
           array(select distinct x.provider collate "C"
                 from (select case n.need
                                when 'email_provider' then case v_email when 'microsoft' then 'microsoft' when 'resend' then 'resend' else 'google' end
                                when 'sms_provider' then coalesce(v_sms, 'twilio')
                                -- not connections: core and webhooks; payments, calendars and e-signatures join when their tasks build them
                                when 'core' then null when 'webhooks' then null
                                when 'payment_provider' then null when 'calendar_provider' then null when 'esign_provider' then null
                                else n.need
                              end as provider
                       from jsonb_array_elements_text(coalesce(t.value -> 'needs', '[]')) n (need)) x
                 where x.provider is not null
                 order by 1)
    from jsonb_each(coalesce(v_def -> 'workflows', '{}')) t
    where not exists (select 1 from public.workflows w where w.client_id = p_client_id and w.key = t.key)
    order by t.key
  loop
    insert into public.workflows (client_id, key, name, draft) values (p_client_id, v_key, v_name, v_definition)
    returning id, updated_at into v_workflow_id, v_updated_at;
    perform public.workflow_publish(v_workflow_id, v_updated_at, v_needs);
  end loop;

  -- Task R4a-2: the pack's saved replies the client has none of by that name yet
  insert into public.snippets (client_id, folder, name, body, channel)
  select p_client_id, s.value ->> 'folder', s.value ->> 'name', s.value ->> 'body', coalesce(s.value ->> 'channel', 'any')
  from jsonb_array_elements(coalesce(v_def -> 'snippets', '[]')) s (value)
  on conflict (client_id, name) do nothing;

  -- Fields: an object with no fields yet keeps the pack's array index; otherwise new fields follow its last one.
  insert into public.field_definitions (client_id, object, key, label, type, options, required, position)
  select p_client_id, f.value ->> 'object', f.value ->> 'key', f.value ->> 'label', f.value ->> 'type',
         f.value -> 'options', coalesce((f.value ->> 'required')::boolean, false),
         case when m.next_position is null then (f.ordinality - 1)::int
              else m.next_position + (row_number() over (partition by f.value ->> 'object' order by f.ordinality))::int - 1
         end
  from jsonb_array_elements(v_def -> 'fields') with ordinality f (value, ordinality)
  left join lateral (
    select max(e.position) + 1 as next_position
    from public.field_definitions e where e.client_id = p_client_id and e.object = f.value ->> 'object') m on true
  where not exists (
    select 1 from public.field_definitions e
    where e.client_id = p_client_id and e.object = f.value ->> 'object' and e.key = f.value ->> 'key')
  on conflict (client_id, object, key) do nothing;
  get diagnostics v_fields = row_count;

  insert into public.segments (client_id, key, name, filter)
  select p_client_id, s.value ->> 'key', s.value ->> 'name', coalesce(s.value -> 'filter', '{}')
  from jsonb_array_elements(v_def -> 'segments') s (value)
  on conflict (client_id, key) do nothing;
  get diagnostics v_segments = row_count;

  -- Tags the client lacks, once each, in pack order.
  select coalesce(array_agg(t.tag order by t.first_at), '{}') into v_new_tags
  from (
    select e.tag, min(e.n) as first_at
    from jsonb_array_elements_text(v_def -> 'tags') with ordinality e (tag, n)
    where e.tag <> all (v_tags)
    group by e.tag) t;

  -- QF-3 SA5: members may not update a client's pack columns, so the pack is set through client_pack_mark (owners and admins; set once,
  -- the version only up); the tags as before. greatest() skips nulls, so a client without a pack takes p_pack_version.
  -- fix round 1 (Minor 7): client_pack_mark acts only for the apply that marks itself here (a transaction-local setting no API caller can
  -- set), so a direct call changes nothing; the mark is cleared again at once
  perform set_config('trifecta.applying_pack', concat_ws(':', p_client_id, p_pack_key, p_pack_version), true);
  perform public.client_pack_mark(p_client_id, p_pack_key, p_pack_version);
  perform set_config('trifecta.applying_pack', '', true);
  if cardinality(v_new_tags) > 0 then
    update public.clients set tag_options = tag_options || v_new_tags where id = p_client_id;
  end if;

  -- Task R5a-1: the pack's services and its "Book a visit" calendar, once the client is on the pack
  if jsonb_typeof(v_def -> 'services') = 'array' and jsonb_array_length(v_def -> 'services') > 0 then
    perform public.apply_pack_services(p_client_id, p_pack_key, p_pack_version);
  end if;

  return jsonb_build_object(
    'pipelines', v_pipelines, 'stages', v_stages, 'fields', v_fields, 'segments', v_segments,
    'tags', cardinality(v_new_tags));
end;
$function$;
revoke execute on function public.apply_pack(bigint, text, int) from public, anon;
grant execute on function public.apply_pack(bigint, text, int) to authenticated;

-- As in 20261107135809_funding_f1_intake.sql; new: the refusal's words (C490).
create or replace function public.vault_value_review_decide(p_review_id bigint, p_use_new boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  r public.vault_value_reviews;
  v_id bigint;
  v_held boolean;
begin
  select * into r from public.vault_value_reviews x where x.id = p_review_id for update;
  if not found or r.client_id not in (select private.vault_client_ids()) then
    raise exception 'Only owners, admins and staff with the vault grant decide a number.' using errcode = 'CR007';
  end if;
  if not private.mfa_fresh() then
    raise exception 'Enter a code from your authenticator app first.' using errcode = '42501';
  end if;
  if p_use_new is null then
    raise exception 'use the new number or keep the one on file' using errcode = '22023';
  end if;
  select v.id, v.legal_hold into v_id, v_held from public.vault_values v
  where v.client_id = r.client_id and v.contact_id = r.contact_id and v.kind = r.kind
  for update;
  if p_use_new then
    if v_held then
      raise exception 'A vault item under legal hold cannot be changed.' using errcode = '55000';
    end if;
    if v_id is null then
      insert into public.vault_values (client_id, contact_id, kind, last4, received_on, updated_by)
      values (r.client_id, r.contact_id, r.kind, r.last4, current_date, (select auth.uid()))
      returning id into v_id;
    else
      update public.vault_values v set last4 = r.last4, received_on = current_date, updated_by = (select auth.uid()), disposed_at = null where v.id = v_id;
    end if;
    insert into private.vault_secrets (client_id, value_id, wrapped_key, ciphertext, kek_version)
    values (r.client_id, v_id, r.wrapped_key, r.ciphertext, r.kek_version)
    on conflict (value_id) do update set wrapped_key = excluded.wrapped_key, ciphertext = excluded.ciphertext, kek_version = excluded.kek_version;
    insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action) values (r.client_id, (select auth.uid()), 'value', v_id, 'replace');
  end if;
  perform private.audit((select c.agency_id from public.clients c where c.id = r.client_id), r.client_id,
                        case when p_use_new then 'vault.review_used' else 'vault.review_kept' end, 'vault_value_review', r.id::text, null,
                        jsonb_build_object('contact_id', r.contact_id, 'kind', r.kind, 'value_id', v_id), (select auth.uid()));
  update public.tasks t set done_at = now() where t.client_id = r.client_id and t.engine_key = 'vault_review:' || r.id and t.done_at is null;
  delete from public.vault_value_reviews x where x.id = r.id;
end;
$$;
