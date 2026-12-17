import crypto from 'node:crypto'
import type { Connector, InboundEvent } from './types'
import { ChannelError } from './types'

/**
 * Telegram: бот (личные сообщения) + комментарии в группе обсуждения канала.
 * Вебхук ставится автоматически при подключении канала (setWebhook) с секретом.
 * Аккаунт = id бота (первая часть токена до ":").
 * Плюс Telegram — клиент может нажать «Поделиться номером», номер приходит точно.
 */
async function tg(token: string, method: string, body: unknown) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const j = await res.json().catch(() => ({}))
  if (!j.ok) throw new ChannelError(`Telegram: ${j.description ?? res.status}`, res.status >= 500 || res.status === 429)
  return j.result
}

export const telegram: Connector & { setWebhook(token: string, url: string): Promise<void> } = {
  network: 'telegram',
  caps: { directMessages: true, comments: true, leadForms: false, privateReplyToComment: false },

  verify(req) {
    const got = req.headers.get('x-telegram-bot-api-secret-token') || ''
    const exp = process.env.TELEGRAM_WEBHOOK_SECRET || ''
    return !!exp && got.length === exp.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(exp))
  },

  parse(u: any): InboundEvent[] {
    const m = u?.message ?? u?.edited_message
    if (!m?.from || m.from.is_bot) return []
    // id бота передаём в URL вебхука: /api/webhooks/telegram?bot=123456
    const accountId = String(u.__bot ?? '')
    const isGroup = m.chat?.type === 'group' || m.chat?.type === 'supergroup'
    const name = [m.from.first_name, m.from.last_name].filter(Boolean).join(' ')
    return [{
      network: 'telegram',
      kind: isGroup ? 'comment' : 'message',
      accountId,
      externalUserId: String(m.from.id),
      username: m.from.username,
      displayName: name || undefined,
      threadId: String(m.chat.id),
      messageId: `${m.chat.id}:${m.message_id}`,
      commentId: isGroup ? `${m.chat.id}:${m.message_id}` : undefined,
      postId: isGroup ? String(m.reply_to_message?.forward_from_message_id ?? m.chat.id) : undefined,
      text: m.text ?? m.caption ?? (m.contact ? `Контакт: ${m.contact.phone_number}` : '[вложение]'),
      // номер из кнопки «Поделиться контактом» — только если это контакт самого человека
      phone: m.contact && m.contact.user_id === m.from.id ? m.contact.phone_number : undefined,
      at: new Date(m.date * 1000),
    }]
  },

  async sendText(ctx, text, buttons) {
    const contactBtn = buttons?.find((b) => b.requestContact)
    const urlBtns = (buttons ?? []).filter((b) => b.url)
    const reply_markup = contactBtn
      ? { keyboard: [[{ text: contactBtn.label, request_contact: true }]], resize_keyboard: true, one_time_keyboard: true }
      : urlBtns.length
        ? { inline_keyboard: urlBtns.map((b) => [{ text: b.label, url: b.url }]) }
        : { remove_keyboard: true }
    const r = await tg(ctx.token, 'sendMessage', { chat_id: ctx.to, text, reply_markup })
    return { externalId: `${ctx.to}:${r.message_id}` }
  },

  async replyToComment(ctx, commentId, text) {
    const [chatId, msgId] = commentId.split(':')
    await tg(ctx.token, 'sendMessage', { chat_id: chatId, text, reply_parameters: { message_id: Number(msgId) } })
  },

  async setWebhook(token, url) {
    await tg(token, 'setWebhook', {
      url, secret_token: process.env.TELEGRAM_WEBHOOK_SECRET,
      allowed_updates: ['message', 'edited_message'],
    })
  },
}
