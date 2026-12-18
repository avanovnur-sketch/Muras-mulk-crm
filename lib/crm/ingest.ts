import 'server-only'
import { connectors } from '../channels'
import type { ChannelRow, InboundEvent, Network } from '../channels/types'
import { supabaseAdmin } from '../supabase/admin'
import { botStep, detectLang, matchKeywords, type Lang } from './bot'
import { normalizePhone } from './phone'
import { loadChannel, sendToConversation } from './send'

const db = () => supabaseAdmin() as any

/** Связь соцсети с типом источника лида */
const SOURCE_KIND = { message: 'direct_message', comment: 'comment', lead_form: 'lead_ad' } as const

async function stageId(code: string): Promise<number> {
  const { data } = await db().from('pipeline_stages').select('id').eq('code', code).single()
  return data.id
}

async function settings(): Promise<Record<string, any>> {
  const { data } = await db().from('settings').select('key,value')
  return Object.fromEntries((data ?? []).map((r: any) => [r.key, r.value]))
}

async function botTexts(lang: Lang): Promise<Record<string, string>> {
  const { data } = await db().from('bot_texts').select('key,body').eq('lang', lang)
  return Object.fromEntries((data ?? []).map((r: any) => [r.key, r.body]))
}

async function findChannel(network: Network, accountId: string, via?: 'wazzup'): Promise<ChannelRow | null> {
  if (via === 'wazzup') {
    const { data } = await db().from('channels').select('id,type,name,external_account_id,settings').eq('type', 'wazzup').eq('is_active', true).limit(1).maybeSingle()
    return data ?? null
  }
  const q = db().from('channels').select('id,type,name,external_account_id,settings').eq('type', network).eq('is_active', true)
  const { data } = accountId ? await q.eq('external_account_id', accountId).maybeSingle() : await q.limit(1).maybeSingle()
  if (data) return data
  // Lead Ads из Instagram приходят через страницу Facebook
  if (network === 'instagram') return findChannel('facebook', accountId)
  return null
}

async function campaignFor(network: Network, externalId?: string, name?: string) {
  if (!externalId) return null
  const { data } = await db().from('campaigns')
    .upsert({ channel_type: network, external_id: externalId, name: name ?? `Кампания ${externalId}` }, { onConflict: 'channel_type,external_id', ignoreDuplicates: false })
    .select('id').single()
  return data?.id ?? null
}

/**
 * Найти или создать карточку клиента.
 * 1) по аккаунту в этой соцсети; 2) по номеру телефона; 3) новая карточка.
 * Если человек уже есть с этим номером, но написал из другой соцсети — склеиваем.
 */
async function resolveClient(ev: InboundEvent, phone: { e164: string; country?: string } | null, lang: Lang, campaignId: string | null) {
  const { data: ident } = await db().from('client_identities').select('client_id')
    .eq('channel_type', ev.network).eq('external_user_id', ev.externalUserId).maybeSingle()

  let byPhone: string | null = null
  if (phone) {
    const { data } = await db().from('clients').select('id').eq('phone_e164', phone.e164).maybeSingle()
    byPhone = data?.id ?? null
  }

  let clientId: string
  let isNew = false
  if (ident && byPhone && ident.client_id !== byPhone) {
    await db().rpc('merge_clients', { p_keep: byPhone, p_drop: ident.client_id })
    clientId = byPhone
  } else if (ident) {
    clientId = ident.client_id
  } else if (byPhone) {
    clientId = byPhone
  } else {
    const [first, ...rest] = (ev.displayName ?? '').split(' ')
    const { data, error } = await db().from('clients').insert({
      first_name: first || ev.username || null,
      last_name: rest.join(' ') || null,
      lang,
      first_channel: ev.network,
      first_campaign_id: campaignId,
      first_post_id: ev.postId ?? null,
      stage_id: await stageId('new'),
    }).select('id').single()
    if (error) throw error
    clientId = data.id
    isNew = true
  }

  if (!ident) {
    await db().from('client_identities').upsert({
      client_id: clientId, channel_type: ev.network, external_user_id: ev.externalUserId,
      username: ev.username ?? null, display_name: ev.displayName ?? null,
    }, { onConflict: 'channel_type,external_user_id' })
  }
  return { clientId, isNew }
}

/** Номер получен: сохранить, перевести на этап «Получен номер», назначить менеджера. */
async function onPhone(clientId: string, phone: { e164: string; country?: string }, network: Network) {
  const { data: c } = await db().from('clients').select('phone_e164, stage_id, pipeline_stages(sort_order)').eq('id', clientId).single()
  if (!c.phone_e164) {
    const patch: any = { phone_e164: phone.e164, phone_country: phone.country ?? null }
    if (network === 'whatsapp') patch.whatsapp_e164 = phone.e164
    if ((c.pipeline_stages?.sort_order ?? 0) < 20) patch.stage_id = await stageId('phone')
    const { error } = await db().from('clients').update(patch).eq('id', clientId)
    // гонка: номер уже записан другой карточке — склеиваем
    if (error?.code === '23505') {
      const { data: other } = await db().from('clients').select('id').eq('phone_e164', phone.e164).single()
      await db().rpc('merge_clients', { p_keep: other.id, p_drop: clientId })
      clientId = other.id
    }
    await db().from('leads').update({ phone_captured: true }).eq('client_id', clientId).eq('phone_captured', false)
  }
  // заявку с номером передаём менеджеру сразу, даже если анкета не завершена (п.8)
  await db().rpc('assign_next_manager', { p_client: clientId, p_method: 'auto' })
  return clientId
}

/** Главная функция: обработать одно входящее событие из любой соцсети. */
export async function ingestEvent(ev: InboundEvent): Promise<void> {
  const connector = ev.via === 'wazzup' ? connectors.wazzup : connectors[ev.network]
  const channel = await findChannel(ev.network, ev.accountId, ev.via)
  const cfg = await settings()
  const defaultCountry = (cfg.default_phone_region ?? 'KG') as any

  // Lead Ads: догружаем ответы анкеты
  if (ev.kind === 'lead_form' && connector.fetchLead && channel) {
    const { token } = await loadChannel(channel.id)
    Object.assign(ev, await connector.fetchLead({ channel, token }, ev.messageId))
  }

  const { data: keywords } = await db().from('bot_keywords').select('word').eq('is_active', true)
  const matched = matchKeywords(ev.text, keywords ?? [])

  const phone = ev.phone ? normalizePhone(ev.phone, defaultCountry) : null
  const phoneInText = !phone ? (await import('./phone')).extractPhone(ev.text, defaultCountry) : null
  const finalPhone = phone ?? phoneInText

  // Комментарий без ключевых слов и без номера — не лид, не создаём карточку
  if (ev.kind === 'comment' && matched.length === 0 && !finalPhone) return

  let lang = detectLang(ev.text)
  const campaignId = await campaignFor(ev.network, ev.campaignExternalId, ev.campaignName)
  let { clientId, isNew } = await resolveClient(ev, finalPhone, lang, campaignId)

  // Язык постоянного клиента меняется, только если в сообщении есть явные признаки другого языка
  if (!isNew) {
    const { data: cl } = await db().from('clients').select('lang').eq('id', clientId).single()
    const prev = (cl?.lang ?? 'ru') as Lang
    lang = detectLang(ev.text, prev)
    if (lang !== prev) await db().from('clients').update({ lang }).eq('id', clientId)
  }

  // Диалог (для комментариев — ветка под публикацией)
  const threadId = ev.kind === 'message' ? ev.threadId : ev.kind === 'comment' ? `post:${ev.threadId}` : ev.threadId
  const { data: conv } = await db().from('conversations').upsert({
    client_id: clientId, channel_id: channel?.id ?? null, channel_type: ev.network, external_thread_id: threadId,
    last_message_at: ev.at.toISOString(),
  }, { onConflict: 'channel_id,external_thread_id' }).select('id, bot_active').single()

  // Сообщение (дубли от повторной доставки вебхука отсекаются уникальным ключом)
  const { error: dupErr } = await db().from('messages').insert({
    conversation_id: conv.id, client_id: clientId, direction: 'in', sender: 'client',
    body: ev.text ?? null, external_id: ev.messageId,
  })
  if (dupErr?.code === '23505') return

  // Лид: новое обращение, если за последние 24 часа из этой соцсети обращений не было
  const since = new Date(Date.now() - 24 * 3.6e6).toISOString()
  const { count } = await db().from('leads').select('id', { count: 'exact', head: true })
    .eq('client_id', clientId).eq('channel_type', ev.network).gte('created_at', since)
  if (!count || ev.kind !== 'message') {
    const { count: total } = await db().from('leads').select('id', { count: 'exact', head: true }).eq('client_id', clientId)
    await db().from('leads').insert({
      client_id: clientId, channel_id: channel?.id ?? null, channel_type: ev.network,
      source_kind: ev.network === 'whatsapp' && ev.adId ? 'whatsapp_link' : ev.network === 'website' ? 'web_form' : SOURCE_KIND[ev.kind],
      campaign_id: campaignId, ad_external_id: ev.adId ?? null, post_external_id: ev.postId ?? null,
      text: ev.text ?? null, matched_keywords: matched, phone_captured: !!finalPhone, is_repeat: (total ?? 0) > 0,
    })
    if (!isNew && (total ?? 0) > 0) {
      // повторное обращение — сообщаем ответственному менеджеру
      const { data: c } = await db().from('clients').select('manager_id').eq('id', clientId).single()
      if (c?.manager_id) await db().from('notifications').insert({ user_id: c.manager_id, kind: 'new_lead', title: 'Повторное обращение', body: `${ev.network}: ${ev.text ?? ''}`.slice(0, 200), client_id: clientId })
    }
  }

  // Анкета Lead Ads / сайта → в карточку
  if (ev.formFields) await applyFormFields(clientId, ev.formFields)
  if (ev.kind === 'lead_form') {
    await db().from('clients').update({ consent_data_at: new Date().toISOString() }).eq('id', clientId).is('consent_data_at', null)
  }

  if (finalPhone) clientId = await onPhone(clientId, finalPhone, ev.network)

  if (!channel) return // канал не подключён в CRM — сохраняем, но не отвечаем

  const texts = await botTexts(lang)
  const waLink = cfg.company_whatsapp ? `https://wa.me/${String(cfg.company_whatsapp).replace(/\D/g, '')}` : undefined
  const { token } = await loadChannel(channel.id).catch(() => ({ token: '' }))

  // Комментарий: публичный ответ + личное сообщение, где соцсеть это позволяет
  if (ev.kind === 'comment' && ev.commentId && token) {
    const ctx = { channel, token, to: ev.externalUserId }
    const publicText = connector.caps.privateReplyToComment
      ? texts.comment_reply
      : `${texts.comment_reply_link ?? texts.comment_reply}${waLink ? ' ' + waLink : ''}`
    await connector.replyToComment?.(ctx, ev.commentId, publicText).catch((e) => logErr(ev, e))
    if (connector.caps.privateReplyToComment && connector.privateReply) {
      await connector.privateReply(ctx, ev.commentId, texts.greeting).catch((e) => logErr(ev, e))
    }
    return
  }

  // Личные сообщения: чат-бот, пока менеджер не взял диалог
  if (ev.kind === 'message' && conv.bot_active && token) {
    await runBot(conv.id, clientId, ev, lang, texts, waLink)
  }
}

async function runBot(conversationId: string, clientId: string, ev: InboundEvent, lang: Lang, texts: Record<string, string>, waLink?: string) {
  const { data: session } = await db().from('bot_sessions').select('step').eq('conversation_id', conversationId).maybeSingle()
  const { data: client } = await db().from('clients').select('phone_e164, opted_out_at').eq('id', clientId).single()
  if (client.opted_out_at) return

  const out = botStep({
    step: (session?.step ?? 'greeting') as any,
    text: ev.text, lang, phoneKnown: !!client.phone_e164,
    canRequestContact: ev.network === 'telegram', waLink, texts,
  })

  const patch: Record<string, unknown> = { ...out.clientPatch }
  if (out.consent === true) Object.assign(patch, { consent_data_at: new Date().toISOString(), consent_messages_at: new Date().toISOString() })
  if (out.optOut) patch.opted_out_at = new Date().toISOString()
  if (Object.keys(patch).length) await db().from('clients').update(patch).eq('id', clientId)

  await db().from('bot_sessions').upsert({
    conversation_id: conversationId, step: out.nextStep, updated_at: new Date().toISOString(),
  })
  if (out.finished) await db().from('conversations').update({ bot_active: false }).eq('id', conversationId)

  for (const r of out.replies) {
    await sendToConversation({ conversationId, text: r.text, sender: 'bot', buttons: r.buttons })
  }
}

const FIELD_MAP: Record<string, string> = {
  city: 'city', город: 'city', country: 'country', страна: 'country',
  purchase_city: 'purchase_city', price: 'est_price', стоимость: 'est_price',
  down_payment: 'down_payment_amount', взнос: 'down_payment_amount',
  term: 'mortgage_term_years', срок: 'mortgage_term_years',
}
async function applyFormFields(clientId: string, fields: Record<string, string>) {
  const patch: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(fields)) {
    const key = FIELD_MAP[k.toLowerCase()]
    if (!key || !v) continue
    patch[key] = ['est_price', 'down_payment_amount', 'mortgage_term_years'].includes(key) ? Number(String(v).replace(/[^\d.]/g, '')) || null : v
  }
  patch.needs = Object.entries(fields).map(([k, v]) => `${k}: ${v}`).join('\n').slice(0, 2000)
  await db().from('clients').update(patch).eq('id', clientId)
}

function logErr(ev: InboundEvent, e: unknown) {
  console.error(`[${ev.network}] reply failed:`, (e as Error).message)
}
