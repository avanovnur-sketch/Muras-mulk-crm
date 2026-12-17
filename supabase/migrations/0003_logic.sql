-- Миграция 0003: логика распределения, SLA 5/15 минут, склейка дублей, секреты каналов

-- ---------- Работает ли сотрудник сейчас по графику ----------
create or replace function is_on_shift(p_schedule jsonb, p_at timestamptz default now())
returns boolean language plpgsql stable set search_path = public as $$
declare
  local_ts timestamp := p_at at time zone coalesce((select value #>> '{}' from settings where key='timezone'), 'Asia/Bishkek');
  dkey text := (array['sun','mon','tue','wed','thu','fri','sat'])[extract(dow from local_ts)::int + 1];
  span jsonb := p_schedule -> dkey;
begin
  if span is null or jsonb_typeof(span) <> 'array' then return false; end if;
  return local_ts::time between (span->>0)::time and (span->>1)::time;
end $$;

-- ---------- Назначение менеджера (равномерно, с учётом графика и нагрузки) ----------
create or replace function assign_next_manager(p_client uuid, p_method assign_method default 'auto', p_exclude uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_mgr uuid;
  v_stage_assigned int := (select id from pipeline_stages where code = 'assigned');
begin
  perform pg_advisory_xact_lock(hashtext('assign_next_manager'));

  -- уже есть менеджер и это не переназначение — ничего не делаем
  if p_method = 'auto' and exists (select 1 from clients where id = p_client and manager_id is not null) then
    return (select manager_id from clients where id = p_client);
  end if;

  with load as (
    select p.id, p.last_assigned_at, p.max_active_clients,
           (select count(*) from assignments a where a.manager_id = p.id and a.closed_at is null) as open_cnt,
           is_on_shift(p.work_schedule) as on_shift
      from profiles p
     where p.is_active and p.in_queue
       and p.role in ('manager','online_manager','call_center')
       and (p_exclude is null or p.id <> p_exclude)
  )
  select id into v_mgr from load
   where open_cnt < max_active_clients
   order by on_shift desc, open_cnt asc, last_assigned_at asc nulls first
   limit 1;

  if v_mgr is null then return null; end if;

  update assignments set closed_at = now() where client_id = p_client and closed_at is null;
  insert into assignments(client_id, manager_id, method, assigned_by) values (p_client, v_mgr, p_method, auth.uid());
  update profiles set last_assigned_at = now() where id = v_mgr;

  update clients c set manager_id = v_mgr,
         stage_id = case when coalesce((select sort_order from pipeline_stages s where s.id = c.stage_id), 0) < 40
                         then v_stage_assigned else c.stage_id end
   where c.id = p_client;

  insert into notifications(user_id, kind, title, body, client_id)
  select v_mgr, 'new_lead', 'Новый клиент назначен вам',
         coalesce(c.first_name, '') || ' ' || coalesce(c.phone_e164, ''), c.id
    from clients c where c.id = p_client;

  return v_mgr;
end $$;

-- ---------- Ручная передача клиента руководителем ----------
create or replace function transfer_client(p_client uuid, p_manager uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (my_role() in ('owner','ceo','deputy','sales_head','admin')) then
    raise exception 'Недостаточно прав';
  end if;
  update assignments set closed_at = now() where client_id = p_client and closed_at is null;
  insert into assignments(client_id, manager_id, method, assigned_by) values (p_client, p_manager, 'transfer', auth.uid());
  update clients set manager_id = p_manager where id = p_client;
  insert into notifications(user_id, kind, title, client_id) values (p_manager, 'new_lead', 'Вам передан клиент', p_client);
end $$;

-- ---------- Контроль скорости ответа: 5 мин — напоминание, 15 мин — руководителю ----------
create or replace function sla_check() returns void
language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_remind int := coalesce((select (value #>> '{}')::int from settings where key = 'sla_reminder_minutes'), 5);
  v_escal  int := coalesce((select (value #>> '{}')::int from settings where key = 'sla_escalation_minutes'), 15);
  v_transfer boolean := coalesce((select (value #>> '{}')::boolean from settings where key = 'sla_auto_transfer'), true);
begin
  for r in
    select a.*, p.full_name, p.work_schedule
      from assignments a join profiles p on p.id = a.manager_id
     where a.closed_at is null and a.first_response_at is null
  loop
    -- считаем только рабочее время менеджера (упрощённо: таймер идёт, пока он на смене)
    continue when not is_on_shift(r.work_schedule);

    if r.reminded_at is null and now() - r.assigned_at >= make_interval(mins => v_remind) then
      update assignments set reminded_at = now() where id = r.id;
      insert into notifications(user_id, kind, title, client_id)
      values (r.manager_id, 'no_response', 'Клиент ждёт ответа уже ' || v_remind || ' мин', r.client_id);
    end if;

    if r.escalated_at is null and now() - r.assigned_at >= make_interval(mins => v_escal) then
      update assignments set escalated_at = now() where id = r.id;
      insert into notifications(user_id, kind, title, body, client_id)
      select p.id, 'escalation', 'Нет ответа ' || v_escal || ' мин', 'Менеджер: ' || r.full_name, r.client_id
        from profiles p where p.is_active and p.role in ('sales_head','deputy','ceo');
      if v_transfer then
        perform assign_next_manager(r.client_id, 'escalation', r.manager_id);
      end if;
    end if;
  end loop;
end $$;

-- ---------- Склейка двух карточек одного человека ----------
create or replace function merge_clients(p_keep uuid, p_drop uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_keep = p_drop then return; end if;
  update client_identities set client_id = p_keep where client_id = p_drop;
  update leads            set client_id = p_keep, is_repeat = true where client_id = p_drop;
  update conversations    set client_id = p_keep where client_id = p_drop;
  update messages         set client_id = p_keep where client_id = p_drop;
  update calls            set client_id = p_keep where client_id = p_drop;
  update client_comments  set client_id = p_keep where client_id = p_drop;
  update tasks            set client_id = p_keep where client_id = p_drop;
  update contracts        set client_id = p_keep where client_id = p_drop;
  update assignments      set client_id = p_keep, closed_at = coalesce(closed_at, now()) where client_id = p_drop;
  update notifications    set client_id = p_keep where client_id = p_drop;
  delete from stage_history where client_id = p_drop;
  -- переносим заполненные поля анкеты, если в основной карточке пусто
  update clients k set
    first_name = coalesce(k.first_name, d.first_name),
    last_name = coalesce(k.last_name, d.last_name),
    country = coalesce(k.country, d.country),
    city = coalesce(k.city, d.city),
    purchase_city = coalesce(k.purchase_city, d.purchase_city),
    est_price = coalesce(k.est_price, d.est_price),
    has_down_payment = coalesce(k.has_down_payment, d.has_down_payment),
    down_payment_amount = coalesce(k.down_payment_amount, d.down_payment_amount),
    employment = coalesce(k.employment, d.employment),
    mortgage_term_years = coalesce(k.mortgage_term_years, d.mortgage_term_years),
    preferred_call_time = coalesce(k.preferred_call_time, d.preferred_call_time),
    consent_data_at = coalesce(k.consent_data_at, d.consent_data_at),
    consent_messages_at = coalesce(k.consent_messages_at, d.consent_messages_at)
  from clients d where k.id = p_keep and d.id = p_drop;
  delete from clients where id = p_drop;
  insert into audit_log(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'merge', 'client', p_keep::text, jsonb_build_object('dropped', p_drop));
end $$;

-- ---------- Токены каналов в Supabase Vault ----------
create or replace function set_channel_secret(p_channel uuid, p_secret text)
returns void language plpgsql security definer set search_path = public, vault as $$
declare v_id uuid;
begin
  select vault_secret_id into v_id from channels where id = p_channel;
  if v_id is null then
    v_id := vault.create_secret(p_secret, 'channel_' || p_channel::text);
    update channels set vault_secret_id = v_id where id = p_channel;
  else
    perform vault.update_secret(v_id, p_secret);
  end if;
end $$;

create or replace function get_channel_secret(p_channel uuid)
returns text language sql stable security definer set search_path = public, vault as $$
  select ds.decrypted_secret from vault.decrypted_secrets ds
    join channels c on c.vault_secret_id = ds.id where c.id = p_channel
$$;

-- Эти функции вызывает только сервер (service_role)
revoke execute on function set_channel_secret(uuid, text) from public, anon, authenticated;
revoke execute on function get_channel_secret(uuid) from public, anon, authenticated;
revoke execute on function sla_check() from public, anon, authenticated;
revoke execute on function merge_clients(uuid, uuid) from public, anon;
revoke execute on function assign_next_manager(uuid, assign_method, uuid) from public, anon;
revoke execute on function transfer_client(uuid, uuid) from public, anon;
revoke execute on function is_on_shift(jsonb, timestamptz) from public, anon;
grant execute on function transfer_client(uuid, uuid) to authenticated;

-- ---------- Профиль создаётся при регистрации сотрудника ----------
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles(id, full_name, role)
  -- роль всегда 'manager'; повышает только администратор (нельзя выдать себе роль при регистрации)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', new.email), 'manager')
  on conflict (id) do nothing;
  return new;
end $$;
revoke execute on function handle_new_user() from public, anon, authenticated;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function handle_new_user();

-- ---------- Обновления в реальном времени для интерфейса ----------
alter publication supabase_realtime add table messages, notifications, clients;

-- ---------- Каждую минуту проверка SLA ----------
create extension if not exists pg_cron;
select cron.schedule('sla-check', '* * * * *', $$select public.sla_check()$$);

-- склейка и автоназначение вызываются только сервером
revoke execute on function merge_clients(uuid, uuid) from authenticated;
revoke execute on function assign_next_manager(uuid, assign_method, uuid) from authenticated;
