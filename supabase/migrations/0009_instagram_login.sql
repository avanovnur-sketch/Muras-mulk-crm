-- Миграция 0009: «Войти через Instagram» — App ID виден администратору на странице «Соцсети»
create or replace function app_config_public() returns jsonb
language sql stable security definer set search_path = public, vault as $$
  select case when can_manage_settings() then
    coalesce(jsonb_object_agg(substr(name, 5), decrypted_secret), '{}'::jsonb) else '{}'::jsonb end
    from vault.decrypted_secrets
   where name in ('cfg:META_VERIFY_TOKEN', 'cfg:WEBSITE_FORM_KEY', 'cfg:OK_WEBHOOK_KEY', 'cfg:INSTAGRAM_APP_ID')
$$;
revoke execute on function app_config_public() from public, anon;
grant execute on function app_config_public() to authenticated;
