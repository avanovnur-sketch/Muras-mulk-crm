-- Миграция 0004: отчёты (п.13, 14, 16) и автоматизация договоров/оплат
-- Все функции SECURITY INVOKER: работают права доступа, менеджер видит только свои цифры.

-- Клиенты, дошедшие до этапа (или дальше) за период
create or replace function reached(p_code text, p_from timestamptz, p_to timestamptz)
returns table(client_id uuid) language sql stable set search_path = public as $$
  select distinct h.client_id
    from stage_history h
    join pipeline_stages s on s.id = h.to_stage_id
   where h.changed_at >= p_from and h.changed_at < p_to
     and not s.is_extra
     and s.sort_order >= (select sort_order from pipeline_stages where code = p_code)
$$;

-- ---------- По соцсетям / источникам ----------
create or replace function report_channels(p_from timestamptz, p_to timestamptz)
returns table(
  channel channel_type, leads bigint, phones bigint, consultations bigint, visits bigint,
  contracts bigint, refusals bigint, revenue numeric, spend numeric,
  cpl numeric, cost_per_phone numeric, cac numeric,
  conv_lead_phone numeric, conv_phone_consult numeric, conv_consult_contract numeric, conv_total numeric, romi numeric
) language sql stable set search_path = public as $$
  with
  l as (select channel_type ch, count(*) leads, count(*) filter (where phone_captured) phones
          from leads where created_at >= p_from and created_at < p_to group by 1),
  cons as (select c.first_channel ch, count(*) n from reached('consultation', p_from, p_to) r join clients c on c.id = r.client_id group by 1),
  vis  as (select c.first_channel ch, count(*) n from reached('visited', p_from, p_to) r join clients c on c.id = r.client_id group by 1),
  ctr  as (select c.first_channel ch, count(*) n from contracts k join clients c on c.id = k.client_id
            where k.signed_at >= p_from::date and k.signed_at < p_to::date group by 1),
  ref  as (select c.first_channel ch, count(distinct h.client_id) n from stage_history h join pipeline_stages s on s.id = h.to_stage_id
            join clients c on c.id = h.client_id where s.code = 'refused' and h.changed_at >= p_from and h.changed_at < p_to group by 1),
  rev  as (select c.first_channel ch, sum(p.amount) n from payments p join contracts k on k.id = p.contract_id join clients c on c.id = k.client_id
            where p.paid_at >= p_from::date and p.paid_at < p_to::date group by 1),
  sp   as (select channel_type ch, sum(amount) n from ad_spend where spend_date >= p_from::date and spend_date < p_to::date group by 1),
  chs  as (select ch from l union select ch from cons union select ch from ctr union select ch from sp union select ch from rev)
  select chs.ch,
         coalesce(l.leads,0), coalesce(l.phones,0), coalesce(cons.n,0), coalesce(vis.n,0),
         coalesce(ctr.n,0), coalesce(ref.n,0), coalesce(rev.n,0), coalesce(sp.n,0),
         round(sp.n / nullif(l.leads,0), 2),
         round(sp.n / nullif(l.phones,0), 2),
         round(sp.n / nullif(ctr.n,0), 2),
         round(100.0 * l.phones / nullif(l.leads,0), 1),
         round(100.0 * cons.n / nullif(l.phones,0), 1),
         round(100.0 * ctr.n / nullif(cons.n,0), 1),
         round(100.0 * ctr.n / nullif(l.leads,0), 2),
         round(100.0 * (coalesce(rev.n,0) - sp.n) / nullif(sp.n,0), 1)
    from chs
    left join l on l.ch = chs.ch left join cons on cons.ch = chs.ch left join vis on vis.ch = chs.ch
    left join ctr on ctr.ch = chs.ch left join ref on ref.ch = chs.ch left join rev on rev.ch = chs.ch
    left join sp on sp.ch = chs.ch
   where chs.ch is not null
   order by coalesce(l.leads,0) desc
$$;

-- ---------- По рекламным кампаниям ----------
create or replace function report_campaigns(p_from timestamptz, p_to timestamptz)
returns table(campaign_id uuid, name text, channel channel_type, leads bigint, phones bigint,
              contracts bigint, revenue numeric, spend numeric, cpl numeric, cac numeric, romi numeric)
language sql stable set search_path = public as $$
  with
  l as (select campaign_id id, count(*) leads, count(*) filter (where phone_captured) phones
          from leads where campaign_id is not null and created_at >= p_from and created_at < p_to group by 1),
  ctr as (select c.first_campaign_id id, count(*) n from contracts k join clients c on c.id = k.client_id
           where c.first_campaign_id is not null and k.signed_at >= p_from::date and k.signed_at < p_to::date group by 1),
  rev as (select c.first_campaign_id id, sum(p.amount) n from payments p join contracts k on k.id = p.contract_id join clients c on c.id = k.client_id
           where c.first_campaign_id is not null and p.paid_at >= p_from::date and p.paid_at < p_to::date group by 1),
  sp as (select campaign_id id, sum(amount) n from ad_spend where campaign_id is not null and spend_date >= p_from::date and spend_date < p_to::date group by 1)
  select cp.id, cp.name, cp.channel_type,
         coalesce(l.leads,0), coalesce(l.phones,0), coalesce(ctr.n,0), coalesce(rev.n,0), coalesce(sp.n,0),
         round(sp.n / nullif(l.leads,0), 2), round(sp.n / nullif(ctr.n,0), 2),
         round(100.0 * (coalesce(rev.n,0) - sp.n) / nullif(sp.n,0), 1)
    from campaigns cp
    left join l on l.id = cp.id left join ctr on ctr.id = cp.id left join rev on rev.id = cp.id left join sp on sp.id = cp.id
   where l.id is not null or sp.id is not null or ctr.id is not null
   order by coalesce(l.leads,0) desc
$$;

-- ---------- KPI менеджеров (п.16) ----------
create or replace function report_managers(p_from timestamptz, p_to timestamptz)
returns table(
  manager_id uuid, full_name text, received bigint, contacted bigint, avg_response_min numeric,
  consultations bigint, invited bigint, visits bigint, contracts bigint, refusals bigint,
  conversion numeric, plan_contracts int, plan_pct numeric, bonus numeric
) language sql stable set search_path = public as $$
  with
  a as (select manager_id m, count(distinct client_id) received,
               count(distinct client_id) filter (where first_response_at is not null) contacted,
               round(avg(extract(epoch from first_response_at - assigned_at) / 60)::numeric, 1) avg_min
          from assignments where assigned_at >= p_from and assigned_at < p_to group by 1),
  st as (select c.manager_id m,
                count(*) filter (where r.code = 'consultation') cons,
                count(*) filter (where r.code = 'invited') inv,
                count(*) filter (where r.code = 'visited') vis
           from (select 'consultation' code, client_id from reached('consultation', p_from, p_to)
                 union all select 'invited', client_id from reached('invited', p_from, p_to)
                 union all select 'visited', client_id from reached('visited', p_from, p_to)) r
           join clients c on c.id = r.client_id group by 1),
  k as (select coalesce(k.manager_id, c.manager_id) m, count(*) n from contracts k join clients c on c.id = k.client_id
         where k.signed_at >= p_from::date and k.signed_at < p_to::date group by 1),
  rf as (select c.manager_id m, count(distinct h.client_id) n from stage_history h join pipeline_stages s on s.id = h.to_stage_id
          join clients c on c.id = h.client_id where s.code = 'refused' and h.changed_at >= p_from and h.changed_at < p_to group by 1),
  pl as (select manager_id m, target_contracts, bonus_rules from kpi_plans
          where month = date_trunc('month', p_from at time zone 'Asia/Bishkek')::date)
  select p.id, p.full_name,
         coalesce(a.received,0), coalesce(a.contacted,0), a.avg_min,
         coalesce(st.cons,0), coalesce(st.inv,0), coalesce(st.vis,0), coalesce(k.n,0), coalesce(rf.n,0),
         round(100.0 * k.n / nullif(a.received,0), 1),
         pl.target_contracts,
         round(100.0 * coalesce(k.n,0) / nullif(pl.target_contracts,0), 0),
         -- бонус: за каждый договор + премия за выполнение плана
         coalesce(k.n,0) * coalesce((pl.bonus_rules->>'per_contract')::numeric, 0)
           + case when pl.target_contracts > 0 and coalesce(k.n,0) >= pl.target_contracts
                  then coalesce((pl.bonus_rules->>'plan_bonus')::numeric, 0) else 0 end
    from profiles p
    left join a on a.m = p.id left join st on st.m = p.id left join k on k.m = p.id
    left join rf on rf.m = p.id left join pl on pl.m = p.id
   where p.role in ('manager','online_manager','call_center') and (p.is_active or a.received > 0)
   order by coalesce(k.n,0) desc, coalesce(a.received,0) desc
$$;

-- ---------- Договор и оплата двигают воронку автоматически ----------
create or replace function on_contract_created() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update clients c set stage_id = (select id from pipeline_stages where code = 'contract')
   where c.id = new.client_id
     and coalesce((select sort_order from pipeline_stages s where s.id = c.stage_id), 0) < 90;
  if new.manager_id is null then
    update contracts set manager_id = (select manager_id from clients where id = new.client_id) where id = new.id;
  end if;
  insert into notifications(user_id, kind, title, client_id)
  select p.id, 'contract', 'Подписан договор', new.client_id from profiles p
   where p.is_active and p.role in ('owner','ceo','sales_head');
  return new;
end $$;
create trigger contracts_after_insert after insert on contracts for each row execute function on_contract_created();

create or replace function on_payment_created() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_client uuid := (select client_id from contracts where id = new.contract_id);
begin
  if new.is_first then
    update clients c set stage_id = (select id from pipeline_stages where code = 'first_payment')
     where c.id = v_client and coalesce((select sort_order from pipeline_stages s where s.id = c.stage_id), 0) < 100;
  end if;
  insert into notifications(user_id, kind, title, body, client_id)
  select p.id, 'payment', 'Поступила оплата', new.amount::text || ' ' || coalesce(new.currency,''), v_client from profiles p
   where p.is_active and p.role in ('owner','ceo','sales_head');
  return new;
end $$;
create trigger payments_after_insert after insert on payments for each row execute function on_payment_created();

-- Уведомление об изменении статуса ответственному менеджеру (если менял не он сам)
create or replace function notify_stage_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_mgr uuid := (select manager_id from clients where id = new.client_id);
begin
  if v_mgr is not null and new.changed_by is not null and new.changed_by <> v_mgr then
    insert into notifications(user_id, kind, title, body, client_id)
    values (v_mgr, 'status', 'Изменён этап клиента', (select name_ru from pipeline_stages where id = new.to_stage_id), new.client_id);
  end if;
  return new;
end $$;
create trigger stage_history_notify after insert on stage_history for each row execute function notify_stage_change();

revoke execute on function on_contract_created() from public, anon, authenticated;
revoke execute on function on_payment_created() from public, anon, authenticated;
revoke execute on function notify_stage_change() from public, anon, authenticated;
revoke execute on function reached(text, timestamptz, timestamptz) from public, anon;
revoke execute on function report_channels(timestamptz, timestamptz) from public, anon;
revoke execute on function report_campaigns(timestamptz, timestamptz) from public, anon;
revoke execute on function report_managers(timestamptz, timestamptz) from public, anon;
grant execute on function reached(text, timestamptz, timestamptz), report_channels(timestamptz, timestamptz),
  report_campaigns(timestamptz, timestamptz), report_managers(timestamptz, timestamptz) to authenticated;

-- Отставание от плана: раз в день в 10:00 по Бишкеку (04:00 UTC) уведомляем, если темп ниже плана
create or replace function plan_lag_check() returns void
language plpgsql security definer set search_path = public as $$
declare
  m_start date := date_trunc('month', now() at time zone 'Asia/Bishkek')::date;
  share numeric := extract(day from now() at time zone 'Asia/Bishkek') / extract(day from (m_start + interval '1 month - 1 day'));
  r record;
begin
  for r in
    select kp.manager_id, kp.target_contracts, p.full_name,
           (select count(*) from contracts k where k.manager_id = kp.manager_id and k.signed_at >= m_start) done
      from kpi_plans kp join profiles p on p.id = kp.manager_id
     where kp.month = m_start and kp.target_contracts > 0 and p.is_active
  loop
    if r.done < floor(r.target_contracts * share * 0.8) then
      insert into notifications(user_id, kind, title, body)
      values (r.manager_id, 'plan_lag', 'Отставание от плана', r.done || ' из ' || r.target_contracts || ' договоров');
      insert into notifications(user_id, kind, title, body)
      select p.id, 'plan_lag', 'Менеджер отстаёт от плана', r.full_name || ': ' || r.done || ' из ' || r.target_contracts
        from profiles p where p.is_active and p.role = 'sales_head';
    end if;
  end loop;
end $$;
revoke execute on function plan_lag_check() from public, anon, authenticated;
select cron.schedule('plan-lag', '0 4 * * *', $$select public.plan_lag_check()$$);
