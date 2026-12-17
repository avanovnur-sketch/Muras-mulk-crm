-- Миграция 0007: удаление подключённого аккаунта соцсети вместе с токеном
create or replace function delete_channel(p_channel uuid) returns void
language plpgsql security definer set search_path = public, vault as $$
declare v_secret uuid; v_type channel_type; v_name text;
begin
  if auth.uid() is not null and not can_manage_settings() then raise exception 'Недостаточно прав'; end if;
  select vault_secret_id, type, name into v_secret, v_type, v_name from channels where id = p_channel;
  if not found then return; end if;
  update conversations set channel_id = null where channel_id = p_channel;
  update leads set channel_id = null where channel_id = p_channel;
  delete from channels where id = p_channel;
  if v_secret is not null then delete from vault.secrets where id = v_secret; end if;
  insert into audit_log(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'channel.delete', 'channel', p_channel::text, jsonb_build_object('type', v_type, 'name', v_name));
end $$;
revoke execute on function delete_channel(uuid) from public, anon;
grant execute on function delete_channel(uuid) to authenticated;
