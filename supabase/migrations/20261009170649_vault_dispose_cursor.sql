-- Funding & Credit pack Task 9, fix round 1 (review). 20261009164124_vault_dispose.sql stays as committed.
--  * vault_dispose_due takes a (kind, id) cursor: each batch of a run starts after the last item the run saw, so one run walks the due
--    set once and items that always fail (a Storage call that keeps failing) cannot fill every batch and block the items after them.
--    The argument list changes, so the function is dropped and created again (create or replace cannot add arguments); the new
--    arguments default to null (from the start), so vault_dispose_due(p_limit) still works.
--  * The storage.objects lookups compare with collate "C", as Storage's own (bucket_id, name collate "C") indexes do, so they use them.
--  * Ruling FR24: a disposed value's last four digits are cleared (last4 = ''), so no part of the number outlives its retention.
-- vault_mark_disposed is otherwise as before: security definer, search_path '', the same checks in the same order, grants restated.

drop function public.vault_dispose_due(int);

-- As 20261009164124_vault_dispose.sql, plus the cursor: only items after (p_after_kind, p_after_id) in (kind, id) order, documents
-- before values. A run passes the last item of its previous batch; null starts from the beginning.
create function public.vault_dispose_due(p_limit int, p_after_kind text default null, p_after_id bigint default null)
returns table (client_id bigint, kind text, id bigint, storage_path text)
language sql stable security definer set search_path = ''
as $$
  select d.client_id, 'document', d.id, d.storage_path
  from public.vault_documents d
  where not d.legal_hold
    and (p_after_kind is null or ('document', d.id) > (p_after_kind, p_after_id))
    and ((d.status = 'stored' and d.retain_until < current_date)
         or (d.status = 'pending' and d.created_at < now() - interval '2 hours')
         or (d.status = 'disposed' and exists (select 1 from storage.objects o where o.bucket_id = 'vault' and o.name = d.storage_path collate "C")))
  union all
  select v.client_id, 'value', v.id, null
  from public.vault_values v
  where not v.legal_hold and v.disposed_at is null and v.retain_until < current_date
    and (p_after_kind is null or ('value', v.id) > (p_after_kind, p_after_id))
  order by 2, 3
  limit least(p_limit, 1000);
$$;

revoke execute on function public.vault_dispose_due(int, text, bigint) from public, anon, authenticated;
grant execute on function public.vault_dispose_due(int, text, bigint) to service_role;

-- As 20261009164124_vault_dispose.sql, with the collate "C" lookup and FR24 (last4 = '' on a disposed value).
create or replace function public.vault_mark_disposed(p_client_id bigint, p_kind text, p_id bigint) returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_doc public.vault_documents;
  v_value public.vault_values;
  v_held boolean;
  v_disposed boolean;
  v_due boolean;
begin
  if p_kind = 'document' then
    select * into v_doc from public.vault_documents d where d.client_id = p_client_id and d.id = p_id for update;
    v_held := v_doc.legal_hold;
    v_disposed := v_doc.status = 'disposed';
    v_due := (v_doc.status = 'stored' and v_doc.retain_until < current_date)
             or (v_doc.status = 'pending' and v_doc.created_at < now() - interval '2 hours');
  elsif p_kind = 'value' then
    select * into v_value from public.vault_values v where v.client_id = p_client_id and v.id = p_id for update;
    v_held := v_value.legal_hold;
    v_disposed := v_value.disposed_at is not null;
    v_due := v_value.retain_until < current_date;
  else
    raise exception 'unknown vault item kind' using errcode = '22023';
  end if;

  if v_held is null then
    raise exception 'no such vault item' using errcode = 'P0002';
  end if;
  if v_held then
    raise exception 'A vault item under legal hold cannot be disposed of.' using errcode = '55000';
  end if;
  if v_disposed then
    return;
  end if;
  if not coalesce(v_due, false) then
    raise exception 'This vault item is not due for disposal.' using errcode = '55000';
  end if;

  if v_doc.status = 'pending'
     and not exists (select 1 from storage.objects o where o.bucket_id = 'vault' and o.name = v_doc.storage_path collate "C") then
    delete from public.vault_documents d where d.id = p_id;
    return;
  end if;

  if p_kind = 'document' then
    delete from private.vault_secrets s where s.document_id = p_id;
    update public.vault_documents d set status = 'disposed', disposed_at = now() where d.id = p_id;
  else
    delete from private.vault_secrets s where s.value_id = p_id;
    update public.vault_values v set disposed_at = now(), last4 = '' where v.id = p_id;
  end if;
  insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action) values (p_client_id, null, p_kind, p_id, 'dispose');
end;
$$;

revoke execute on function public.vault_mark_disposed(bigint, text, bigint) from public, anon, authenticated;
grant execute on function public.vault_mark_disposed(bigint, text, bigint) to service_role;
