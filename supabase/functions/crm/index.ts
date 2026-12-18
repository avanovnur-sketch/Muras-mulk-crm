/**
 * Supabase Edge Function «crm» — серверная часть, которой нужен полный доступ к базе.
 * Ключ доступа Supabase передаёт функции сам, поэтому сайту CRM секретный ключ не нужен,
 * а бот отвечает 24/7, даже когда сайт на бесплатном хостинге «спит».
 *
 *   GET/POST /crm/webhooks/<соцсеть>   приём вебхуков всех соцсетей
 *   POST     /crm/cron                 фоновые задачи (вызывает pg_cron каждые 2 минуты)
 *   POST     /crm/admin                действия сотрудников, которым нужен полный доступ
 *
 * Загрузка: `node scripts/prepare-edge-src.mjs` → supabase/functions/crm/src (импорты .ts и npm:), затем deploy.
 */
import { createClient } from '@supabase/supabase-js'
import { connectors, isNetwork } from '../../../lib/channels'
import { telegram } from '../../../lib/channels/telegram'
import { tiktok } from '../../../lib/channels/tiktok'
import { youtube } from '../../../lib/channels/youtube'
import { whatsapp } from '../../../lib/channels/whatsapp'
import { wazzup } from '../../../lib/channels/wazzup'
import { instagramConnect, instagramRefresh } from '../../../lib/channels/instagram-oauth'
import { ingestEvent } from '../../../lib/crm/ingest'
import { processWebhookEvent } from '../../../lib/crm/process'
import { loadChannel, sendToConversation } from '../../../lib/crm/send'
import { supabaseAdmin } from '../../../lib/supabase/admin'

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SECRET = (() => {
  try { return JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default } catch { return undefined }
})() ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const PUBLISHABLE = (() => {
  try { return JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') ?? '{}').default } catch { return undefined }
})() ?? Deno.env.get('SUPABASE_ANON_KEY')!
const FN_URL = `${SUPABASE_URL}/functions/v1/crm`

// Код коннекторов читает настройки из process.env. В Supabase настоящий process.env только для чтения,
// поэтому подменяем process своим объектом (это делает шапка, которую добавляет scripts/prepare-edge-src.mjs)
const ENV: Record<string, string | undefined> = (globalThis as any).process.env
Object.assign(ENV, { NEXT_PUBLIC_SUPABASE_URL: SUPABASE_URL, SUPABASE_SECRET_KEY: SECRET, APP_URL: FN_URL })

let cfgLoadedAt = 0
async function loadConfig() {
  if (Date.now() - cfgLoadedAt < 60_000) return
  const { data } = await (supabaseAdmin() as any).rpc('get_app_config')
  Object.assign(ENV, data ?? {})
  cfgLoadedAt = Date.now()
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...CORS } })
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-form-key' }
const background = (p: Promise<unknown>) => (typeof EdgeRuntime !== 'undefined' ? EdgeRuntime.waitUntil(p) : p)

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  const parts = new URL(req.url).pathname.split('/').filter(Boolean)
  const i = parts.indexOf('crm')
  const [section, arg] = parts.slice(i + 1)
  try {
    await loadConfig()
    if (section === 'webhooks' && arg) return await webhook(req, arg)
    if (section === 'cron') return await cron(req)
    if (section === 'admin') return await admin(req)
    if (section === 'health') return json({ ok: true })
    return json({ error: 'not found' }, 404)
  } catch (e) {
    console.error('[crm]', e)
    return json({ error: (e as Error).message }, 500)
  }
})

// ---------------------------------------------------------------- вебхуки
async function webhook(req: Request, network: string) {
  if (!isNetwork(network)) return json({ error: 'unknown network' }, 404)
  const connector = connectors[network]
  if (req.method === 'GET') return connector.handshake?.(req, '') ?? new Response('ok')

  const raw = await req.text()
  const hs = connector.handshake?.(req, raw)
  if (hs) return hs
  if (!(await connector.verify(req, raw))) return new Response('bad signature', { status: 401 })

  let payload: any
  try { payload = raw ? JSON.parse(raw) : {} } catch { payload = Object.fromEntries(new URLSearchParams(raw)) }
  if (network === 'telegram') payload.__bot = new URL(req.url).searchParams.get('bot')

  const { data, error } = await (supabaseAdmin() as any)
    .from('webhook_events').insert({ channel_type: network, payload }).select('id').single()
  if (error) return new Response('db error', { status: 500 })
  background(processWebhookEvent(data.id, network, payload))
  return new Response('ok', { status: 200, headers: CORS })
}

// ---------------------------------------------------------------- фоновые задачи
async function cron(req: Request) {
  if (req.headers.get('authorization') !== `Bearer ${ENV.CRON_SECRET}`) return json({ error: 'unauthorized' }, 401)
  const db = supabaseAdmin() as any
  const report = { webhooks: 0, outbox: 0, polled: 0, errors: [] as string[] }

  const { data: failed } = await db.from('webhook_events').select('id, channel_type, payload')
    .neq('status', 'done').lt('attempts', 5).lt('received_at', new Date(Date.now() - 60_000).toISOString())
    .order('received_at').limit(30)
  for (const w of failed ?? []) { await processWebhookEvent(w.id, w.channel_type, w.payload); report.webhooks++ }

  const { data: queued } = await db.from('outbox').select('*').eq('status', 'pending')
    .lte('next_try_at', new Date().toISOString()).order('id').limit(30)
  for (const o of queued ?? []) {
    await db.from('outbox').update({ status: 'sending' }).eq('id', o.id)
    const r = await sendToConversation({ conversationId: o.conversation_id, ...o.payload })
    const attempts = o.attempts + 1
    await db.from('outbox').update(r.ok ? { status: 'done' } : {
      status: r.queued || attempts >= 8 ? 'failed' : 'pending', attempts, last_error: r.error,
      next_try_at: new Date(Date.now() + 2 ** attempts * 60_000).toISOString(),
    }).eq('id', o.id)
    report.outbox++
  }

  // YouTube и TikTok — опрос раз в ~6 минут (каждый третий вызов)
  // Токены «Входа через Instagram» живут 60 дней — продлеваем, когда осталось меньше 20
  if (new Date().getUTCHours() === 3 && new Date().getMinutes() < 2) {
    const { data: igs } = await db.from('channels').select('id, settings').eq('type', 'instagram').eq('is_active', true)
    for (const ch of igs ?? []) {
      if (ch.settings?.api !== 'instagram_login' || !ch.settings?.expires_at) continue
      if (new Date(ch.settings.expires_at).getTime() - Date.now() > 20 * 86400_000) continue
      try {
        const { token } = await loadChannel(ch.id)
        const r = await instagramRefresh(token)
        await db.rpc('set_channel_secret', { p_channel: ch.id, p_secret: r.token })
        await db.from('channels').update({ settings: { ...ch.settings, expires_at: r.expiresAt } }).eq('id', ch.id)
      } catch (e) { report.errors.push(`instagram refresh: ${(e as Error).message}`) }
    }
  }

  if (new Date().getMinutes() % 6 < 2) {
    const { data: polled } = await db.from('channels').select('id, type').in('type', ['youtube', 'tiktok']).eq('is_active', true)
    for (const ch of polled ?? []) {
      try {
        const { channel, token } = await loadChannel(ch.id)
        const list = ch.type === 'youtube' ? await youtube.listComments({ channel, token }) : await tiktok.listComments({ channel, token })
        for (const ev of list) { await ingestEvent(ev); report.polled++ }
      } catch (e) { report.errors.push(`${ch.type}: ${(e as Error).message}`) }
    }
  }
  return json(report)
}

// ---------------------------------------------------------------- действия сотрудников
const SETTINGS_ROLES = ['owner', 'ceo', 'admin']
const APP_SECRET_NAMES = ['INSTAGRAM_APP_ID', 'INSTAGRAM_APP_SECRET', 'META_APP_SECRET', 'THREADS_APP_SECRET', 'VK_CONFIRMATION_CODE', 'VK_SECRET', 'TIKTOK_APP_SECRET', 'META_GRAPH_VERSION']

async function admin(req: Request) {
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  const sb = supabaseAdmin() as any
  const { data: u } = await sb.auth.getUser(jwt)
  if (!u?.user) return json({ error: 'Требуется вход' }, 401)
  const { data: me } = await sb.from('profiles').select('id, role, is_active').eq('id', u.user.id).single()
  if (!me?.is_active) return json({ error: 'Доступ закрыт' }, 403)
  // клиент от имени сотрудника — работают его права (RLS)
  const asUser = createClient(SUPABASE_URL, PUBLISHABLE, { global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false } })
  const body = await req.json().catch(() => ({}))
  const isAdmin = SETTINGS_ROLES.includes(me.role)
  const audit = (action: string, entity: string, entity_id: string | null, details: object = {}) =>
    sb.from('audit_log').insert({ actor_id: me.id, action, entity, entity_id, details })

  switch (body.action) {
    case 'send_message': {
      const { data: conv } = await asUser.from('conversations').select('id, client_id').eq('id', body.conversation_id).single()
      if (!conv) return json({ error: 'Нет доступа к диалогу' }, 403)
      if (me.role === 'auditor') return json({ error: 'Только просмотр' }, 403)
      await sb.from('conversations').update({ bot_active: false }).eq('id', conv.id)
      const r = await sendToConversation({ conversationId: conv.id, text: String(body.text ?? '').slice(0, 4000), sender: 'staff', staffId: me.id })
      return json(r)
    }

    case 'send_template': {
      // WhatsApp: после 24 часов молчания клиента писать можно только одобренным шаблоном
      const { data: conv } = await asUser.from('conversations').select('id, client_id, channel_id, channel_type, external_thread_id').eq('id', body.conversation_id).single()
      if (!conv) return json({ error: 'Нет доступа к диалогу' }, 403)
      if (conv.channel_type !== 'whatsapp') return json({ error: 'Шаблоны есть только в WhatsApp' }, 400)
      if (me.role === 'auditor') return json({ error: 'Только просмотр' }, 403)
      const name = String(body.template ?? '').trim()
      if (!/^[a-z0-9_]+$/.test(name)) return json({ error: 'Название шаблона — латиница, цифры и _' }, 400)
      try {
        const { channel, token } = await loadChannel(conv.channel_id)
        const params = Array.isArray(body.params) ? body.params.map(String) : []
        const r = await whatsapp.sendTemplate({ channel, token, to: conv.external_thread_id }, name, String(body.lang || 'ru'), params)
        await sb.from('messages').insert({
          conversation_id: conv.id, client_id: conv.client_id, direction: 'out', sender: 'staff', staff_id: me.id,
          body: `[шаблон ${name}]${params.length ? ' ' + params.join(', ') : ''}`, template_name: name, external_id: r.externalId ?? null, status: 'sent',
        })
        await sb.from('conversations').update({ bot_active: false, last_message_at: new Date().toISOString() }).eq('id', conv.id)
        return json({ ok: true })
      } catch (e) { return json({ error: (e as Error).message }, 400) }
    }

    case 'instagram_connect': {
      if (!isAdmin) return json({ error: 'Недостаточно прав' }, 403)
      if (!ENV.INSTAGRAM_APP_ID || !ENV.INSTAGRAM_APP_SECRET) return json({ error: 'Сначала укажите App ID и App Secret Instagram на странице «Соцсети»' }, 400)
      try {
        const r = await instagramConnect({
          appId: ENV.INSTAGRAM_APP_ID, appSecret: ENV.INSTAGRAM_APP_SECRET,
          code: String(body.code ?? ''), redirectUri: String(body.redirect_uri ?? ''), version: ENV.META_GRAPH_VERSION,
        })
        const settings = { api: 'instagram_login', username: r.username, expires_at: r.expiresAt }
        const { data: existing } = await sb.from('channels').select('id').eq('type', 'instagram').eq('external_account_id', r.accountId).maybeSingle()
        let id = existing?.id
        if (id) await sb.from('channels').update({ settings, is_active: true }).eq('id', id)
        else {
          const { data: ch, error } = await sb.from('channels').insert({
            type: 'instagram', name: r.username ? `@${r.username}` : 'Instagram', external_account_id: r.accountId, settings,
          }).select('id').single()
          if (error) return json({ error: error.message }, 400)
          id = ch.id
        }
        await sb.rpc('set_channel_secret', { p_channel: id, p_secret: r.token })
        await audit('channel.connect', 'channel', id, { type: 'instagram', via: 'instagram_login', username: r.username })
        return json({ ok: true, username: r.username })
      } catch (e) { return json({ error: (e as Error).message }, 400) }
    }

    case 'save_channel': {
      if (!isAdmin) return json({ error: 'Недостаточно прав' }, 403)
      if (!isNetwork(body.type)) return json({ error: 'Неизвестная соцсеть' }, 400)
      const token = String(body.token ?? '').trim()
      let accountId = String(body.external_account_id ?? '').trim()
      if (body.type === 'wazzup') {
        if (!token) return json({ error: 'Вставьте API-ключ Wazzup' }, 400)
        if (!ENV.WAZZUP_WEBHOOK_KEY) return json({ error: 'Не задан ключ вебхука Wazzup' }, 500)
        let chans: any[] = []
        try { chans = await wazzup.listChannels(token) } catch (e) { return json({ error: `Ключ не подходит: ${(e as Error).message}` }, 400) }
        const { data: old } = await sb.from('channels').select('id').eq('type', 'wazzup').maybeSingle()
        const settings = { channels: chans.map((c: any) => ({ id: c.channelId, transport: c.transport, name: c.name ?? c.plainId, state: c.state })) }
        let id = old?.id
        if (id) await sb.from('channels').update({ name: String(body.name), settings, is_active: true }).eq('id', id)
        else {
          const { data: ch, error } = await sb.from('channels').insert({ type: 'wazzup', name: String(body.name), external_account_id: null, settings }).select('id').single()
          if (error) return json({ error: error.message }, 400)
          id = ch.id
        }
        await sb.rpc('set_channel_secret', { p_channel: id, p_secret: token })
        try { await wazzup.subscribe(token, `${FN_URL}/webhooks/wazzup?key=${ENV.WAZZUP_WEBHOOK_KEY}`) }
        catch (e) { return json({ ok: true, warning: `Ключ сохранён, но вебхук Wazzup не установлен: ${(e as Error).message}` }) }
        await audit('channel.connect', 'channel', id, { type: 'wazzup', channels: settings.channels.length })
        const names = settings.channels.map((c: any) => `${c.transport}${c.name ? ' ' + c.name : ''}`).join(', ')
        return json({ ok: true, warning: settings.channels.length ? `✅ Wazzup подключён. Каналы: ${names}` : '✅ Ключ принят. Теперь добавьте Instagram/WhatsApp в кабинете Wazzup — сообщения сразу пойдут в CRM.' })
      }
      if (body.type === 'telegram' && token && !accountId) accountId = token.split(':')[0]
      const { data: ch, error } = await sb.from('channels').insert({
        type: body.type, name: String(body.name), external_account_id: accountId || null, settings: body.settings ?? {},
      }).select('id').single()
      if (error) return json({ error: error.message }, 400)
      if (token) {
        await sb.rpc('set_channel_secret', { p_channel: ch.id, p_secret: token })
        if (body.type === 'telegram') {
          try { await telegram.setWebhook(token, `${FN_URL}/webhooks/telegram?bot=${accountId}`) }
          catch (e) { return json({ ok: true, warning: `Канал сохранён, но вебхук Telegram не установлен: ${(e as Error).message}` }) }
        }
      }
      await audit('channel.connect', 'channel', ch.id, { type: body.type })
      return json({ ok: true })
    }

    case 'set_app_secret': {
      if (!isAdmin) return json({ error: 'Недостаточно прав' }, 403)
      if (!APP_SECRET_NAMES.includes(body.name)) return json({ error: 'Нельзя менять' }, 400)
      await sb.rpc('set_app_secret', { p_name: body.name, p_value: String(body.value ?? '').trim() })
      cfgLoadedAt = 0
      await audit('config.set', 'config', body.name)
      return json({ ok: true })
    }

    case 'list_staff_auth': {
      if (!isAdmin) return json({ error: 'Недостаточно прав' }, 403)
      const { data } = await sb.auth.admin.listUsers({ perPage: 1000 })
      return json({
        users: (data?.users ?? []).map((x: any) => ({
          id: x.id, email: x.email, last: x.last_sign_in_at, mfa: (x.factors ?? []).some((f: any) => f.status === 'verified'),
        })),
      })
    }

    case 'create_staff': {
      if (!isAdmin) return json({ error: 'Недостаточно прав' }, 403)
      if (body.role === 'owner' && me.role !== 'owner') return json({ error: 'Роль «Собственник» может выдать только собственник' }, 403)
      if (String(body.password ?? '').length < 10) return json({ error: 'Пароль — минимум 10 символов' }, 400)
      const { data, error } = await sb.auth.admin.createUser({
        email: String(body.email).trim().toLowerCase(), password: String(body.password), email_confirm: true,
        user_metadata: { full_name: String(body.full_name) },
      })
      if (error) return json({ error: error.message }, 400)
      await sb.from('profiles').update({ role: body.role, full_name: String(body.full_name), phone: body.phone || null }).eq('id', data.user.id)
      await audit('staff.create', 'profile', data.user.id, { role: body.role })
      return json({ ok: true })
    }

    case 'set_staff_active': {
      if (!isAdmin) return json({ error: 'Недостаточно прав' }, 403)
      if (body.id === me.id) return json({ error: 'Нельзя заблокировать себя' }, 400)
      const { data: target } = await sb.from('profiles').select('role').eq('id', body.id).single()
      if (target?.role === 'owner' && me.role !== 'owner') return json({ error: 'Собственника может блокировать только собственник' }, 403)
      const active = !!body.active
      await sb.from('profiles').update({ is_active: active, in_queue: active }).eq('id', body.id)
      await sb.auth.admin.updateUserById(body.id, { ban_duration: active ? 'none' : '876000h' })
      if (!active) {
        const { data: open } = await sb.from('assignments').select('client_id').eq('manager_id', body.id).is('closed_at', null)
        for (const a of open ?? []) await sb.rpc('assign_next_manager', { p_client: a.client_id, p_method: 'transfer', p_exclude: body.id })
      }
      await audit(active ? 'staff.unblock' : 'staff.block', 'profile', body.id)
      return json({ ok: true })
    }

    default:
      return json({ error: 'unknown action' }, 400)
  }
}
