import 'server-only'
import { connectors } from '../channels'
import type { ChannelRow, ReplyButton } from '../channels/types'
import { ChannelError } from '../channels/types'
import { supabaseAdmin } from '../supabase/admin'

const db = () => supabaseAdmin() as any

export async function loadChannel(channelId: string): Promise<{ channel: ChannelRow; token: string }> {
  const { data: channel } = await db().from('channels').select('id,type,name,external_account_id,settings').eq('id', channelId).single()
  if (!channel) throw new ChannelError('Канал не найден', false)
  const { data: token } = await db().rpc('get_channel_secret', { p_channel: channelId })
  if (!token) throw new ChannelError(`Для канала «${channel.name}» не задан токен доступа`, false)
  return { channel, token }
}

/**
 * Отправка сообщения клиенту в его диалог (любой соцсети).
 * Если API временно недоступен — сообщение ставится в очередь outbox и отправится позже.
 */
export async function sendToConversation(opts: {
  conversationId: string
  text: string
  sender: 'bot' | 'staff' | 'system'
  staffId?: string
  buttons?: ReplyButton[]
}): Promise<{ ok: boolean; queued?: boolean; error?: string }> {
  const { data: conv } = await db().from('conversations')
    .select('id, client_id, channel_id, channel_type, external_thread_id, clients(opted_out_at, last_inbound_at)')
    .eq('id', opts.conversationId).single()
  if (!conv) return { ok: false, error: 'Диалог не найден' }
  if (conv.clients?.opted_out_at && opts.sender !== 'staff') return { ok: false, error: 'Клиент отказался от сообщений' }

  let loaded: { channel: ChannelRow; token: string }
  try { loaded = await loadChannel(conv.channel_id) } catch (e) { return { ok: false, error: (e as Error).message } }
  const viaWazzup = loaded.channel.type === 'wazzup'

  // WhatsApp Business API: вне 24-часового окна свободный текст запрещён — нужен шаблон
  if (!viaWazzup && conv.channel_type === 'whatsapp' && conv.clients?.last_inbound_at) {
    const hours = (Date.now() - new Date(conv.clients.last_inbound_at).getTime()) / 3.6e6
    if (hours > 24) return { ok: false, error: 'Прошло больше 24 часов после сообщения клиента — в WhatsApp можно отправить только одобренный шаблон' }
  }

  const connector = viaWazzup ? connectors.wazzup : connectors[conv.channel_type as keyof typeof connectors]
  if (!connector?.sendText) return { ok: false, error: 'В этой соцсети нельзя писать в личные сообщения' }

  try {
    const { channel, token } = loaded
    const r = await connector.sendText({ channel, token, to: conv.external_thread_id, threadId: conv.external_thread_id }, opts.text, opts.buttons)
    await db().from('messages').insert({
      conversation_id: conv.id, client_id: conv.client_id, direction: 'out', sender: opts.sender,
      staff_id: opts.staffId ?? null, body: opts.text, external_id: r.externalId ?? null, status: 'sent',
    })
    await db().from('conversations').update({ last_message_at: new Date().toISOString() }).eq('id', conv.id)
    return { ok: true }
  } catch (e) {
    const err = e as ChannelError
    if (err.retryable !== false) {
      await db().from('outbox').insert({
        conversation_id: conv.id,
        payload: { text: opts.text, sender: opts.sender, staffId: opts.staffId, buttons: opts.buttons },
        last_error: String(err.message),
      })
      return { ok: false, queued: true, error: 'Соцсеть недоступна, сообщение отправится автоматически' }
    }
    return { ok: false, error: err.message }
  }
}
