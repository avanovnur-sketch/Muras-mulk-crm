-- MURAS MULK — LEAD CRM
-- Миграция 0001: основная структура базы
-- PostgreSQL / Supabase

create extension if not exists pgcrypto;

-- =========================================================
-- 1. СПРАВОЧНИКИ И ТИПЫ
-- =========================================================

create type user_role as enum (
  'owner',            -- Собственник
  'ceo',              -- Генеральный директор
  'deputy',           -- Заместитель
  'sales_head',       -- Руководитель продаж
  'admin',            -- Администратор
  'manager',          -- Менеджер по клиентам
  'call_center',      -- Колл-центр
  'online_manager',   -- Онлайн-менеджер
  'marketer',         -- Маркетолог
  'auditor'           -- Внутренний контроль
);

create type channel_type as enum (
  'whatsapp', 'instagram', 'facebook', 'telegram', 'tiktok',
  'youtube', 'threads', 'vk', 'ok', 'website', 'phone', 'other'
);

create type lead_source_kind as enum (
  'comment', 'direct_message', 'lead_ad', 'whatsapp_link',
  'web_form', 'call', 'manual', 'other'
);

create type msg_direction as enum ('in', 'out');
create type msg_sender as enum ('client', 'bot', 'staff', 'system');
create type lang_code as enum ('ru', 'ky');
create type employment_kind as enum ('official', 'unofficial', 'self_employed', 'none');
create type assign_method as enum ('auto', 'manual', 'escalation', 'transfer');

-- Филиалы (масштабирование)
create table branches (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  city text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Сотрудники (связаны с auth.users)
create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  phone text,
  role user_role not null default 'manager',
  branch_id uuid references branches(id),
  is_active boolean not null default true,      -- блокировка уволенных
  in_queue boolean not null default true,       -- участвует в распределении
  max_active_clients int not null default 60,   -- лимит нагрузки
  work_schedule jsonb not null default
    '{"mon":["09:00","18:00"],"tue":["09:00","18:00"],"wed":["09:00","18:00"],"thu":["09:00","18:00"],"fri":["09:00","18:00"],"sat":["10:00","15:00"],"sun":null}',
  last_seen_at timestamptz,
  last_assigned_at timestamptz,
  ui_lang lang_code not null default 'ru',
  created_at timestamptz not null default now()
);

-- Индивидуальные права поверх роли (п.19)
create table permission_overrides (
  user_id uuid references profiles(id) on delete cascade,
  permission text not null,            -- напр. 'export.excel', 'clients.view_all'
  allowed boolean not null,
  primary key (user_id, permission)
);

-- Подключённые аккаунты соцсетей и номера WhatsApp (п.2)
create table channels (
  id uuid primary key default gen_random_uuid(),
  type channel_type not null,
  name text not null,                   -- "Instagram @murasmulk", "WhatsApp +996..."
  external_account_id text,             -- page_id / ig_user_id / phone_number_id / bot id
  branch_id uuid references branches(id),
  is_active boolean not null default true,
  -- токены храним в Supabase Vault, здесь только ссылка
  vault_secret_id uuid,
  settings jsonb not null default '{}',
  created_at timestamptz not null default now(),
  unique (type, external_account_id)
);

-- Этапы воронки (п.10, настраиваемые)
create table pipeline_stages (
  id serial primary key,
  code text unique not null,
  name_ru text not null,
  name_ky text not null,
  sort_order int not null,
  is_extra boolean not null default false,     -- отказ / повторный контакт / отложено
  is_final boolean not null default false,
  is_active boolean not null default true
);

create table refusal_reasons (
  id serial primary key,
  name_ru text not null,
  name_ky text not null,
  is_active boolean not null default true
);

-- Рекламные кампании
create table campaigns (
  id uuid primary key default gen_random_uuid(),
  channel_type channel_type not null,
  external_id text,
  name text not null,
  started_at date,
  ended_at date,
  created_at timestamptz not null default now(),
  unique (channel_type, external_id)
);

-- Расходы на рекламу (через API или вручную, п.14)
create table ad_spend (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid references campaigns(id) on delete cascade,
  channel_type channel_type not null,
  spend_date date not null,
  amount numeric(14,2) not null,
  currency text not null default 'USD',
  source text not null default 'manual',     -- 'api' | 'manual'
  created_by uuid references profiles(id),
  created_at timestamptz not null default now()
);

-- =========================================================
-- 2. КЛИЕНТЫ (п.6, 8, 9)
-- =========================================================

create table clients (
  id uuid primary key default gen_random_uuid(),
  public_no bigint generated always as identity unique,   -- уникальный ID для людей
  first_name text,
  last_name text,
  phone_e164 text unique,                 -- +996..., исключение дублей
  whatsapp_e164 text,
  phone_country char(2),                  -- KG, RU, KZ ...
  lang lang_code not null default 'ru',

  -- откуда пришёл впервые
  first_channel channel_type,
  first_campaign_id uuid references campaigns(id),
  first_post_id text,

  -- анкета квалификации
  country text,
  city text,
  purchase_city text,
  property_type text,                     -- квартира / дом
  est_price numeric(14,2),
  est_price_currency text default 'USD',
  has_down_payment boolean,
  down_payment_amount numeric(14,2),
  employment employment_kind,
  mortgage_term_years int,
  preferred_call_time text,
  needs text,

  -- работа с клиентом
  manager_id uuid references profiles(id),
  stage_id int references pipeline_stages(id),
  refusal_reason_id int references refusal_reasons(id),
  next_contact_at timestamptz,
  result text,

  -- согласия (п.17)
  consent_data_at timestamptz,
  consent_messages_at timestamptz,
  opted_out_at timestamptz,
  deleted_at timestamptz,                 -- мягкое удаление / анонимизация

  last_inbound_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index clients_manager_idx on clients(manager_id);
create index clients_stage_idx on clients(stage_id);
create index clients_created_idx on clients(created_at desc);
create index clients_next_contact_idx on clients(next_contact_at) where next_contact_at is not null;

-- Аккаунты клиента в разных соцсетях — склейка в одну карточку
create table client_identities (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients(id) on delete cascade,
  channel_type channel_type not null,
  external_user_id text not null,        -- IGSID / PSID / wa_id / telegram user id
  username text,
  display_name text,
  created_at timestamptz not null default now(),
  unique (channel_type, external_user_id)
);

-- Каждое обращение (лид) — повторные сохраняются в той же карточке (п.3, 6)
create table leads (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients(id) on delete cascade,
  channel_id uuid references channels(id),
  channel_type channel_type not null,
  source_kind lead_source_kind not null,
  campaign_id uuid references campaigns(id),
  ad_external_id text,
  post_external_id text,
  text text,
  matched_keywords text[] default '{}',
  phone_captured boolean not null default false,
  is_repeat boolean not null default false,
  created_at timestamptz not null default now()
);
create index leads_client_idx on leads(client_id);
create index leads_created_idx on leads(created_at desc);
create index leads_channel_idx on leads(channel_type, created_at desc);

-- =========================================================
-- 3. ПЕРЕПИСКА (п.7)
-- =========================================================

create table conversations (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients(id) on delete cascade,
  channel_id uuid references channels(id),
  channel_type channel_type not null,
  external_thread_id text,
  bot_active boolean not null default true,
  last_message_at timestamptz,
  created_at timestamptz not null default now(),
  unique (channel_id, external_thread_id)
);

create table messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references conversations(id) on delete cascade,
  client_id uuid not null references clients(id) on delete cascade,
  direction msg_direction not null,
  sender msg_sender not null,
  staff_id uuid references profiles(id),
  body text,
  media jsonb,
  template_name text,                  -- шаблон WhatsApp
  external_id text,
  status text,                         -- sent / delivered / read / failed
  created_at timestamptz not null default now(),
  unique (conversation_id, external_id)
);
create index messages_conv_idx on messages(conversation_id, created_at);

-- Звонки (на будущее, IP-телефония)
create table calls (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients(id) on delete cascade,
  staff_id uuid references profiles(id),
  direction msg_direction not null,
  duration_sec int,
  recording_url text,
  outcome text,
  created_at timestamptz not null default now()
);

create table client_comments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients(id) on delete cascade,
  author_id uuid references profiles(id),
  body text not null,
  created_at timestamptz not null default now()
);

-- =========================================================
-- 4. ВОРОНКА, РАСПРЕДЕЛЕНИЕ, ЗАДАЧИ (п.10, 11, 15)
-- =========================================================

create table stage_history (
  id bigint generated always as identity primary key,
  client_id uuid not null references clients(id) on delete cascade,
  from_stage_id int references pipeline_stages(id),
  to_stage_id int not null references pipeline_stages(id),
  changed_by uuid references profiles(id),
  note text,
  changed_at timestamptz not null default now()
);
create index stage_history_client_idx on stage_history(client_id, changed_at);
create index stage_history_time_idx on stage_history(changed_at);

create table assignments (
  id bigint generated always as identity primary key,
  client_id uuid not null references clients(id) on delete cascade,
  manager_id uuid not null references profiles(id),
  assigned_by uuid references profiles(id),
  method assign_method not null,
  assigned_at timestamptz not null default now(),
  first_response_at timestamptz,         -- скорость ответа (KPI)
  reminded_at timestamptz,               -- напоминание через 5 мин
  escalated_at timestamptz,              -- уведомление руководителю через 15 мин
  closed_at timestamptz
);
create index assignments_open_idx on assignments(manager_id) where closed_at is null;
create index assignments_sla_idx on assignments(assigned_at) where first_response_at is null and closed_at is null;

create table tasks (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references clients(id) on delete cascade,
  assignee_id uuid references profiles(id),
  kind text not null,                    -- callback / consultation / office_visit / docs
  title text,
  due_at timestamptz,
  done_at timestamptz,
  created_by uuid references profiles(id),
  created_at timestamptz not null default now()
);

create table contracts (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients(id) on delete cascade,
  manager_id uuid references profiles(id),
  number text,
  amount numeric(14,2),
  currency text default 'USD',
  signed_at date,
  created_at timestamptz not null default now()
);

create table payments (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references contracts(id) on delete cascade,
  amount numeric(14,2) not null,
  currency text default 'USD',
  is_first boolean not null default false,
  paid_at date not null,
  created_at timestamptz not null default now()
);

create table notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  kind text not null,       -- new_lead / phone_captured / no_response / escalation / status / contract / payment / plan_lag / tech_error
  title text not null,
  body text,
  client_id uuid references clients(id) on delete cascade,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on notifications(user_id, created_at desc) where read_at is null;

-- =========================================================
-- 5. БОТ (п.4, 5)
-- =========================================================

create table bot_keywords (
  id serial primary key,
  word text not null,
  lang lang_code not null,
  is_active boolean not null default true,
  unique (word, lang)
);

create table bot_texts (
  key text not null,           -- greeting / ask_phone / ask_city / thanks / comment_reply ...
  lang lang_code not null,
  body text not null,
  updated_by uuid references profiles(id),
  updated_at timestamptz not null default now(),
  primary key (key, lang)
);

create table bot_sessions (
  conversation_id uuid primary key references conversations(id) on delete cascade,
  step text not null default 'greeting',
  answers jsonb not null default '{}',
  updated_at timestamptz not null default now()
);

-- =========================================================
-- 6. KPI И ПЛАНЫ (п.16)
-- =========================================================

create table kpi_plans (
  id uuid primary key default gen_random_uuid(),
  manager_id uuid references profiles(id) on delete cascade,  -- null = план отдела
  month date not null,                   -- первое число месяца
  target_leads int,
  target_contacts int,
  target_consultations int,
  target_visits int,
  target_contracts int,
  bonus_rules jsonb not null default '{}',
  unique (manager_id, month)
);

-- =========================================================
-- 7. НАСТРОЙКИ, ЖУРНАЛ, НАДЁЖНОСТЬ (п.11, 17, 18)
-- =========================================================

create table settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

create table audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references profiles(id),
  action text not null,                  -- view / update / export / delete / login ...
  entity text,
  entity_id text,
  details jsonb,
  ip inet,
  created_at timestamptz not null default now()
);
create index audit_log_time_idx on audit_log(created_at desc);

-- Все входящие вебхуки сохраняются сначала сюда — повторная обработка при сбоях
create table webhook_events (
  id bigint generated always as identity primary key,
  channel_type channel_type not null,
  payload jsonb not null,
  status text not null default 'pending',   -- pending / done / failed
  attempts int not null default 0,
  last_error text,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);
create index webhook_events_pending_idx on webhook_events(received_at) where status <> 'done';

-- Исходящие сообщения в очередь — повтор, если API недоступен
create table outbox (
  id bigint generated always as identity primary key,
  conversation_id uuid references conversations(id) on delete cascade,
  payload jsonb not null,
  status text not null default 'pending',
  attempts int not null default 0,
  next_try_at timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now()
);

-- =========================================================
-- 8. ТРИГГЕРЫ
-- =========================================================

create or replace function touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

create trigger clients_touch before update on clients
  for each row execute function touch_updated_at();

-- История смены этапов — автоматически (п.10)
create or replace function log_stage_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (tg_op = 'INSERT' and new.stage_id is not null)
     or (tg_op = 'UPDATE' and new.stage_id is distinct from old.stage_id) then
    insert into stage_history(client_id, from_stage_id, to_stage_id, changed_by)
    values (new.id, case when tg_op = 'UPDATE' then old.stage_id end, new.stage_id, auth.uid());
  end if;
  return new;
end $$;

create trigger clients_stage_log after insert or update of stage_id on clients
  for each row execute function log_stage_change();

-- Первый ответ менеджера фиксирует скорость ответа
create or replace function mark_first_response() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.direction = 'out' and new.sender = 'staff' then
    update assignments
       set first_response_at = new.created_at
     where client_id = new.client_id
       and first_response_at is null
       and closed_at is null;
  elsif new.direction = 'in' then
    update clients set last_inbound_at = new.created_at where id = new.client_id;
  end if;
  return new;
end $$;

create trigger messages_first_response after insert on messages
  for each row execute function mark_first_response();

-- =========================================================
-- 9. ПРАВА ДОСТУПА (RLS)
-- =========================================================

create or replace function my_role() returns user_role
language sql stable security definer set search_path = public as $$
  select role from profiles where id = auth.uid() and is_active
$$;

-- Видит всех клиентов
create or replace function sees_all() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('owner','ceo','deputy','sales_head','admin','auditor','marketer'), false)
$$;

create or replace function can_manage_settings() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('owner','ceo','admin'), false)
$$;

create or replace function can_see_client(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select sees_all()
      or exists (select 1 from clients c where c.id = cid and c.manager_id = auth.uid())
$$;

alter table branches            enable row level security;
alter table profiles            enable row level security;
alter table permission_overrides enable row level security;
alter table channels            enable row level security;
alter table pipeline_stages     enable row level security;
alter table refusal_reasons     enable row level security;
alter table campaigns           enable row level security;
alter table ad_spend            enable row level security;
alter table clients             enable row level security;
alter table client_identities   enable row level security;
alter table leads               enable row level security;
alter table conversations       enable row level security;
alter table messages            enable row level security;
alter table calls               enable row level security;
alter table client_comments     enable row level security;
alter table stage_history       enable row level security;
alter table assignments         enable row level security;
alter table tasks               enable row level security;
alter table contracts           enable row level security;
alter table payments            enable row level security;
alter table notifications       enable row level security;
alter table bot_keywords        enable row level security;
alter table bot_texts           enable row level security;
alter table bot_sessions        enable row level security;
alter table kpi_plans           enable row level security;
alter table settings            enable row level security;
alter table audit_log           enable row level security;
alter table webhook_events      enable row level security;
alter table outbox              enable row level security;

-- Справочники: читают все сотрудники, меняют админы
create policy ref_read on pipeline_stages for select to authenticated using (my_role() is not null);
create policy ref_write on pipeline_stages for all to authenticated using (can_manage_settings()) with check (can_manage_settings());
create policy rr_read on refusal_reasons for select to authenticated using (my_role() is not null);
create policy rr_write on refusal_reasons for all to authenticated using (can_manage_settings()) with check (can_manage_settings());
create policy br_read on branches for select to authenticated using (my_role() is not null);
create policy br_write on branches for all to authenticated using (can_manage_settings()) with check (can_manage_settings());
create policy ch_read on channels for select to authenticated using (my_role() is not null);
create policy ch_write on channels for all to authenticated using (can_manage_settings()) with check (can_manage_settings());
create policy bk_read on bot_keywords for select to authenticated using (my_role() is not null);
create policy bk_write on bot_keywords for all to authenticated using (can_manage_settings()) with check (can_manage_settings());
create policy bt_read on bot_texts for select to authenticated using (my_role() is not null);
create policy bt_write on bot_texts for all to authenticated using (can_manage_settings()) with check (can_manage_settings());
create policy st_read on settings for select to authenticated using (my_role() is not null);
create policy st_write on settings for all to authenticated using (can_manage_settings()) with check (can_manage_settings());

-- Сотрудники
create policy pr_read on profiles for select to authenticated using (my_role() is not null);
create policy pr_write on profiles for all to authenticated using (can_manage_settings()) with check (can_manage_settings());
create policy po_rw on permission_overrides for all to authenticated using (can_manage_settings()) with check (can_manage_settings());

-- Маркетинг
create policy cp_read on campaigns for select to authenticated using (sees_all());
create policy cp_write on campaigns for all to authenticated
  using (my_role() in ('owner','ceo','admin','marketer')) with check (my_role() in ('owner','ceo','admin','marketer'));
create policy as_read on ad_spend for select to authenticated using (sees_all());
create policy as_write on ad_spend for all to authenticated
  using (my_role() in ('owner','ceo','admin','marketer')) with check (my_role() in ('owner','ceo','admin','marketer'));

-- Клиенты: менеджер видит только своих (п.12)
create policy cl_read on clients for select to authenticated using (can_see_client(id) and deleted_at is null);
create policy cl_update on clients for update to authenticated
  using (can_see_client(id) and my_role() <> 'auditor')
  with check (can_see_client(id));
create policy cl_insert on clients for insert to authenticated with check (my_role() is not null and my_role() <> 'auditor');

-- Всё, что привязано к клиенту
create policy ci_rw on client_identities for select to authenticated using (can_see_client(client_id));
create policy ld_rw on leads for select to authenticated using (can_see_client(client_id));
create policy cv_rw on conversations for select to authenticated using (can_see_client(client_id));
create policy ms_read on messages for select to authenticated using (can_see_client(client_id));
create policy ms_ins on messages for insert to authenticated
  with check (can_see_client(client_id) and direction = 'out' and sender = 'staff' and staff_id = auth.uid());
create policy ca_rw on calls for all to authenticated using (can_see_client(client_id)) with check (can_see_client(client_id));
create policy cc_read on client_comments for select to authenticated using (can_see_client(client_id));
create policy cc_ins on client_comments for insert to authenticated with check (can_see_client(client_id) and author_id = auth.uid());
create policy sh_read on stage_history for select to authenticated using (can_see_client(client_id));
create policy asg_read on assignments for select to authenticated using (can_see_client(client_id));
create policy tk_rw on tasks for all to authenticated
  using (assignee_id = auth.uid() or sees_all()) with check (assignee_id = auth.uid() or sees_all());
create policy ct_rw on contracts for all to authenticated using (can_see_client(client_id)) with check (can_see_client(client_id));
create policy pm_rw on payments for all to authenticated
  using (exists (select 1 from contracts c where c.id = contract_id and can_see_client(c.client_id)))
  with check (exists (select 1 from contracts c where c.id = contract_id and can_see_client(c.client_id)));

-- Личные уведомления
create policy nt_own on notifications for select to authenticated using (user_id = auth.uid());
create policy nt_upd on notifications for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- KPI: менеджер видит свой план, руководство — все
create policy kp_read on kpi_plans for select to authenticated using (manager_id = auth.uid() or sees_all());
create policy kp_write on kpi_plans for all to authenticated
  using (my_role() in ('owner','ceo','deputy','sales_head')) with check (my_role() in ('owner','ceo','deputy','sales_head'));

-- Журнал: читает только собственник и внутренний контроль
create policy al_read on audit_log for select to authenticated using (my_role() in ('owner','ceo','auditor'));

-- bot_sessions, webhook_events, outbox — только сервер (service_role), политик нет
