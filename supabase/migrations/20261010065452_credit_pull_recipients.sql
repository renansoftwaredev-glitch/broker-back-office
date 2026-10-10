-- Funding & Credit pack Task 24, carry 5: a credit-pull consent may name the lenders that check, as a data-sharing or application consent
-- may (lender_ids, and lender_names, the names the client reads on the link; authorization_scope_valid already checks both for any kind).
-- Earlier migrations stay as committed; each changed function is a create or replace that keeps its security mode and search_path, with
-- its revokes and grants restated.
--  * authorization_scope_keys: credit_pull also takes lender_ids and lender_names. src/lib/funding/authorizations.ts keeps the copy
--    (AUTH_SCOPE_KEYS), tied to this function by tests/integration/document-link.test.ts. The table check that reads it needs no re-check:
--    the list only grew.
--  * package_check: a credit-pull grant counts for a lender when it names that lender by id, by name (a grant naming no ids, as for data
--    sharing), or names no lender at all, as every grant before this did; a grant naming other lenders does not count. Otherwise as
--    20261010053620_submissions.sql. When the newest grant of the pull type names other lenders, an older one naming none is not looked
--    for: the safe failure is asking again (as for data sharing, Task 23).

-- As 20261010020151_lenders.sql, plus lender_ids and lender_names for credit_pull.
create or replace function public.authorization_scope_keys(p_kind text) returns text[]
language sql immutable parallel safe set search_path = ''
as $$
  select case p_kind
    when 'data_sharing' then array['data_classes', 'lender_classes', 'lender_ids', 'lender_names']
    when 'credit_pull' then array['lender_ids', 'lender_names', 'pull_type']
    when 'application' then array['attested', 'issuer', 'lender_ids', 'lender_names', 'product']
    when 'share_summary' then array['reports', 'target_client_id', 'target_name']
    else array[]::text[]
  end;
$$;

revoke execute on function public.authorization_scope_keys(text) from public, anon;
grant execute on function public.authorization_scope_keys(text) to authenticated, service_role;

-- As 20261010053620_submissions.sql, except problem 2 (credit_pull), above.
create or replace function public.package_check(p_opportunity_id bigint, p_lender_id bigint, p_product text, p_issuer text default null) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_client_id bigint;
  v_contact_id bigint;
  v_owner uuid;
  v_custom jsonb;
  v_lender public.lenders;
  v_agreement boolean;
  v_bars_fee boolean;
  v_card boolean;
  v_sba boolean;
  v_pull text;
  v_match jsonb;
  v_id bigint;
  v_ids bigint[] := '{}';
  v_problems jsonb := '[]';
  v_message text;
begin
  select o.client_id into v_client_id from public.opportunities o where o.id = p_opportunity_id;
  perform private.require_client_access(v_client_id); -- null (no such deal) is refused like a client out of reach
  select o.contact_id, o.owner_user_id, o.custom into v_contact_id, v_owner, v_custom
  from public.opportunities o where o.id = p_opportunity_id
  for update;
  if not coalesce(p_product = any (public.funding_product_options()), false) then
    raise exception 'product is not one of the funding products' using errcode = '22023';
  end if;
  select * into v_lender from public.lenders l where l.client_id = v_client_id and l.id = p_lender_id;
  if not found then
    raise exception 'lender not found' using errcode = '22023';
  end if;
  v_card := p_product in ('Business credit card', '0% card') or coalesce(v_custom -> 'card_product' = 'true'::jsonb, false);
  v_sba := p_product = 'SBA' or coalesce(v_custom -> 'sba_deal' = 'true'::jsonb, false);

  -- 0. lender (FR45): active, with an active agreement
  select count(*) > 0, coalesce(bool_and(a.extra_client_fee_allowed is false), false) into v_agreement, v_bars_fee
  from public.lender_agreements a
  where a.client_id = v_client_id and a.lender_id = v_lender.id and a.status = 'active';
  v_message := case
    when v_lender.status = 'paused' then format('%s is paused. Choose another lender or resume it.', v_lender.name)
    when v_lender.status = 'offboarded' then format('%s is offboarded.', v_lender.name)
    when v_lender.status in ('prospect', 'applying') then format('Sign an agreement with %s before submitting.', v_lender.name)
    when not v_agreement then format('Upload the signed agreement with %s before submitting.', v_lender.name)
  end;
  if v_message is not null then
    v_problems := v_problems || jsonb_build_object('code', 'lender', 'message', v_message);
  end if;

  -- 1. data_sharing: the lender by id, by name (a grant naming no ids), or its class in words
  v_id := coalesce(
    private.authorization_in_force(v_client_id, v_contact_id, 'data_sharing', jsonb_build_object('lender_ids', jsonb_build_array(v_lender.id))),
    (select a.id from public.authorizations a
     where a.id = private.authorization_in_force(v_client_id, v_contact_id, 'data_sharing',
                                                 jsonb_build_object('lender_names', jsonb_build_array(v_lender.name)))
       and not (a.scope ? 'lender_ids')),
    private.authorization_in_force(v_client_id, v_contact_id, 'data_sharing',
                                   jsonb_build_object('lender_classes', jsonb_build_array(private.lender_class_words(v_lender.class)))));
  if v_id is null then
    v_problems := v_problems || jsonb_build_object('code', 'data_sharing', 'message',
      format('Get the client''s authorization to share their file with %s', v_lender.name));
  else
    v_ids := v_ids || v_id;
  end if;

  -- 2. credit_pull: the pull type the lender states for the product, from a grant naming the lender by id, by name (a grant naming no
  --    ids), or naming no lender at all (Task 24)
  select c.pull_type into v_pull from public.lender_criteria c
  where c.client_id = v_client_id and c.lender_id = v_lender.id and c.product = p_product;
  if v_pull is null then
    v_problems := v_problems || jsonb_build_object('code', 'credit_pull', 'message',
      format('Enter %s''s credit pull type for %s first', v_lender.name, p_product));
  else
    v_id := coalesce(
      private.authorization_in_force(v_client_id, v_contact_id, 'credit_pull',
                                     jsonb_build_object('pull_type', v_pull, 'lender_ids', jsonb_build_array(v_lender.id))),
      (select a.id from public.authorizations a
       where a.id = private.authorization_in_force(v_client_id, v_contact_id, 'credit_pull',
                                                   jsonb_build_object('pull_type', v_pull, 'lender_names', jsonb_build_array(v_lender.name)))
         and not (a.scope ? 'lender_ids')),
      (select a.id from public.authorizations a
       where a.id = private.authorization_in_force(v_client_id, v_contact_id, 'credit_pull', jsonb_build_object('pull_type', v_pull))
         and not (a.scope ? 'lender_ids') and not (a.scope ? 'lender_names')));
    if v_id is null then
      v_problems := v_problems || jsonb_build_object('code', 'credit_pull', 'message',
        format('Get the client''s %s credit pull authorization for %s', v_pull, v_lender.name));
    else
      v_ids := v_ids || v_id;
    end if;
  end if;

  -- 3. application: this deal, lender and product; a card's issuer too (one grant per issuer)
  v_match := jsonb_build_object('opportunity_id', p_opportunity_id, 'product', p_product)
             || case when v_card then jsonb_build_object('issuer', p_issuer) else '{}' end;
  v_id := coalesce(
    private.authorization_in_force(v_client_id, v_contact_id, 'application', v_match || jsonb_build_object('lender_ids', jsonb_build_array(v_lender.id))),
    (select a.id from public.authorizations a
     where a.id = private.authorization_in_force(v_client_id, v_contact_id, 'application',
                                                 v_match || jsonb_build_object('lender_names', jsonb_build_array(v_lender.name)))
       and not (a.scope ? 'lender_ids')));
  if v_id is null then
    v_problems := v_problems || jsonb_build_object('code', 'application', 'message',
      format('Get the client''s application authorization for %s, %s', v_lender.name, p_product));
  else
    v_ids := v_ids || v_id;
  end if;

  -- 4. fee_terms: a client fee unless SBA, a card, or every active agreement bars extra fees (not stated does not bar)
  if not v_sba and not v_card and not v_bars_fee then
    v_id := private.authorization_in_force(v_client_id, v_contact_id, 'fee_terms', '{}'::jsonb);
    if v_id is null then
      v_problems := v_problems || jsonb_build_object('code', 'fee_terms', 'message', 'Get the client''s acceptance of the fee terms');
    else
      v_ids := v_ids || v_id;
    end if;
  end if;

  -- 5. sba_form_159 (ruling FR36: no state-registration problem comes before it)
  if v_sba and coalesce(btrim(v_custom ->> 'sba_form_159_done_on'), '') = '' then
    v_problems := v_problems || jsonb_build_object('code', 'sba_form_159', 'message',
      'Complete SBA Form 159: agent, payer, amounts, itemization over $2,500, SAM check');
  end if;

  for v_message in select p ->> 'message' from jsonb_array_elements(v_problems) p loop
    insert into public.tasks (client_id, contact_id, opportunity_id, title, assignee_user_id)
    select v_client_id, v_contact_id, p_opportunity_id, v_message, coalesce(v_owner, (select auth.uid()))
    where not exists (select 1 from public.tasks t
                      where t.client_id = v_client_id and t.opportunity_id = p_opportunity_id and t.title = v_message and t.done_at is null);
  end loop;

  return jsonb_build_object('ok', jsonb_array_length(v_problems) = 0, 'problems', v_problems,
    'authorization_ids', (select coalesce(jsonb_agg(distinct i order by i), '[]') from unnest(v_ids) i));
end;
$$;

revoke execute on function public.package_check(bigint, bigint, text, text) from public, anon;
grant execute on function public.package_check(bigint, bigint, text, text) to authenticated;
