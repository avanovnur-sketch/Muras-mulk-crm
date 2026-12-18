import type { Connector, InboundEvent, Network } from './types'
import { ChannelError } from './types'

/**
 * Wazzup24 — посредник с одобренным доступом Meta. Instagram и WhatsApp подключаются в кабинете Wazzup
 * кнопкой, без регистрации разработчика Meta. CRM получает сообщения вебхуком и отвечает через API Wazzup.
 *
 * Вебхук: /webhooks/wazzup?key=WAZZUP_WEBHOOK_KEY (ставится автоматически при подключении API-ключа).
 * Диалог хранится как "channelId:chatType:chatId", чтобы ответ ушёл в тот же канал и чат.
 */
const API = 'https://api.wazzup24.com/v3'
const NET: Record<string, Network> = { instagram: 'instagram', whatsapp: 'whatsapp', telegram: 'telegram' }

export async function wz(token: string, path: string, init?: { method?: string; body?: unknown }) {
  const res = await fetch(`${API}/${path}`, {
    method: init?.method ?? (init?.body ? 'POST' : 'GET'),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: init?.body ? JSON.stringify(init.body) : undefined,
  })
  const text = await res.text()
  let j: any = {}
  try { j = text ? JSON.parse(text) : {} } catch { j = { raw: text } }
  if (!res.ok) {
    const msg = j?.description ?? j?.error ?? j?.message ?? j?.raw ?? res.status
    throw new ChannelError(`Wazzup: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`, res.status >= 500 || res.status === 429)
  }
  return j
}

function split(thread: string) {
  const [channelId, chatType, ...rest] = thread.split(':')
  return { channelId, chatType, chatId: rest.join(':') }
}

export const wazzup: Connector & {
  subscribe(token: string, url: string): Promise<void>
  listChannels(token: string): Promise<{ channelId: string; transport: string; plainId?: string; state?: string; name?: string }[]>
} = {
  network: 'wazzup',
  caps: { directMessages: true, comments: true, leadForms: false, privateReplyToComment: false },

  verify(req) {
    const key = new URL(req.url).searchParams.get('key') ?? ''
    const exp = process.env.WAZZUP_WEBHOOK_KEY ?? ''
    return !!exp && key === exp
  },

  parse(p: any): InboundEvent[] {
    const out: InboundEvent[] = []
    for (const m of p?.messages ?? []) {
      if (m.isEcho !== false) continue // только входящие от клиентов
      const network = NET[m.chatType]
      if (!network) continue
      const isComment = !!m.instPost
      const thread = `${m.channelId}:${m.chatType}:${m.chatId}`
      out.push({
        network,
        via: 'wazzup',
        kind: isComment ? 'comment' : 'message',
        accountId: String(m.channelId),
        externalUserId: `${m.chatType}:${m.chatId}`,
        threadId: thread,
        messageId: `wz:${m.messageId}`,
        commentId: isComment ? `${thread}|${m.messageId}` : undefined,
        postId: isComment ? String(m.instPost?.id ?? '') : undefined,
        username: m.chatType === 'instagram' ? String(m.chatId) : m.contact?.username,
        displayName: m.contact?.name,
        text: m.text ?? (m.contentUri ? '[вложение]' : m.type === 'missing_call' ? '[пропущенный звонок]' : '[сообщение]'),
        phone: m.chatType === 'whatsapp' ? `+${String(m.chatId).replace(/\D/g, '')}` : m.contact?.phone,
        at: m.dateTime ? new Date(m.dateTime) : new Date(),
      })
    }
    return out
  },

  async sendText(ctx, text, buttons) {
    const { channelId, chatType, chatId } = split(ctx.threadId ?? ctx.to)
    const links = chatType === 'whatsapp' ? [] : (buttons ?? []).filter((b) => b.url)
    const full = links.length ? `${text}\n\n${links.map((b) => `${b.label}: ${b.url}`).join('\n')}` : text
    const r = await wz(ctx.token, 'message', { body: { channelId, chatType, chatId, text: full } })
    return { externalId: r?.messageId ? `wz:${r.messageId}` : undefined }
  },

  async replyToComment(ctx, commentId, text) {
    const [thread, refMessageId] = commentId.split('|')
    const { channelId, chatType, chatId } = split(thread)
    await wz(ctx.token, 'message', { body: { channelId, chatType, chatId, text, refMessageId } })
  },

  async subscribe(token, url) {
    await wz(token, 'webhooks', {
      method: 'PATCH',
      body: { webhooksUri: url, subscriptions: { messagesAndStatuses: true, contactsAndDealsCreation: false, channelsUpdates: true, templateStatus: false } },
    })
  },

  async listChannels(token) {
    const r = await wz(token, 'channels')
    return Array.isArray(r) ? r : (r?.data ?? [])
  },
}
