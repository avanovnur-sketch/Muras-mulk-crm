import type { Connector, InboundEvent } from './types'
import { ChannelError } from './types'

/**
 * Одноклассники — сообщения группы через Bot API (api.ok.ru/graph).
 * Вебхук подписывается запросом /graph/me/subscribe с адресом /api/webhooks/ok?key=...
 * Аккаунт = id группы.
 */
export const ok: Connector = {
  network: 'ok',
  caps: { directMessages: true, comments: false, leadForms: false, privateReplyToComment: false },

  verify(req) {
    // OK не подписывает запросы — проверяем секретный ключ в адресе вебхука
    const key = new URL(req.url).searchParams.get('key')
    return !!process.env.OK_WEBHOOK_KEY && key === process.env.OK_WEBHOOK_KEY
  },

  parse(p: any): InboundEvent[] {
    if (p?.webhookType !== 'MESSAGE_CREATED') return []
    return [{
      network: 'ok', kind: 'message',
      accountId: String(p.recipient?.group_id ?? p.recipient?.chat_id ?? ''),
      externalUserId: String(p.sender?.user_id),
      displayName: p.sender?.name,
      threadId: String(p.recipient?.chat_id),
      messageId: String(p.message?.mid ?? `${p.recipient?.chat_id}:${p.timestamp}`),
      text: p.message?.text ?? '[вложение]',
      at: new Date(p.timestamp ?? Date.now()),
    }]
  },

  async sendText(ctx, text) {
    const chat = ctx.threadId ?? ctx.to
    const url = new URL(`https://api.ok.ru/graph/me/messages/${chat}`)
    url.searchParams.set('access_token', ctx.token)
    const res = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json;charset=utf-8' },
      body: JSON.stringify({ recipient: { chat_id: chat }, message: { text } }),
    })
    const j = await res.json().catch(() => ({}))
    if (!res.ok || j.error_code) throw new ChannelError(`OK: ${j.error_msg ?? res.status}`, res.status >= 500)
    return { externalId: j.message_id }
  },
}
