-- Миграция 0005: база сама вызывает /api/cron сайта каждые 2 минуты
-- (повтор вебхуков и исходящих, опрос YouTube и TikTok)
-- Адрес сайта и CRON_SECRET хранятся в Supabase Vault, в код не попадают:
--   select vault.create_secret('<CRON_SECRET>', 'app_cron_secret');
--   select vault.create_secret('https://<адрес-сайта>', 'app_url');
create extension if not exists pg_net;

create or replace function call_app_cron() returns void
language plpgsql security definer set search_path = public, vault, net as $$
declare
  v_url text := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url');
  v_key text := (select decrypted_secret from vault.decrypted_secrets where name = 'app_cron_secret');
begin
  if v_url is null or v_key is null then return; end if;
  perform net.http_get(
    url := v_url || '/api/cron',
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_key),
    timeout_milliseconds := 55000
  );
end $$;
revoke execute on function call_app_cron() from public, anon, authenticated;
select cron.schedule('app-cron', '*/2 * * * *', $$select public.call_app_cron()$$);
