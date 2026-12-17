import type { Connector, InboundEvent } from './types'
import { ChannelError } from './types'

/**
 * ВКонтакте — сообщения сообщества, комментарии на стене, лид-формы.
 * Callback API: в настройках сообщества указать адрес /api/webhooks/vk,
 * события message_new, wall_reply_new, lead_forms_new. Аккаунт = group_id.
 */
const V = '5.199'

async function vk(token: string, method: string, params: Record<string, string | number>) {
  const body = new URLSearchParams(Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])))
  body.set('access_token', token)
  body.set('v', V)
  const res = await fetch(`https://api.vk.com/method/${method}`, { method: 'POST', body })
  const j = await res.json().catch(() => ({}))
  if (j.error) throw new ChannelError(`VK: ${j.error.error_msg}`, [6, 10].includes(j.error.error_code))
  return j.response
}

export const vkConnector: Connector = {
  network: 'vk',
  caps: { directMessages: true, comments: true, leadForms: true, privateReplyToComment: false },

  verify(_req, raw) {
    try {
      const p = JSON.parse(raw)
      if (p.type === 'confirmation') return true
      return !!process.env.VK_SECRET && p.secret === process.env.VK_SECRET
    } catch { return false }
  },

  handshake(req, raw) {
    if (req.method !== 'POST') return null
    try {
      if (JSON.parse(raw).type === 'confirmation') return new Response(process.env.VK_CONFIRMATION_CODE ?? '', { status: 200 })
    } catch { /* ignore */ }
    return null
  },

  parse(p: any): InboundEvent[] {
    const accountId = String(p?.group_id ?? '')
    const o = p?.object
    if (p?.type === 'message_new') {
      const m = o.message ?? o
      if (m.from_id <= 0) return []
      return [{
        network: 'vk', kind: 'message', accountId,
        externalUserId: String(m.from_id), threadId: String(m.peer_id),
        messageId: String(m.id || m.conversation_message_id), text: m.text || '[вложение]',
        at: new Date(m.date * 1000),
      }]
    }
    if (p?.type === 'wall_reply_new' && o.from_id > 0) {
      return [{
        network: 'vk', kind: 'comment', accountId,
        externalUserId: String(o.from_id), threadId: String(o.post_id),
        messageId: String(o.id), commentId: `${o.post_id}:${o.id}`, postId: String(o.post_id),
        text: o.text, at: new Date(o.date * 1000),
      }]
    }
    if (p?.type === 'lead_forms_new') {
      const fields: Record<string, string> = {}
      for (const a of o.answers ?? []) fields[a.key] = a.answer?.value ?? a.answer
      return [{
        network: 'vk', kind: 'lead_form', accountId,
        externalUserId: String(o.user_id), threadId: `form:${o.form_id}`,
        messageId: String(o.lead_id), text: 'Заявка из лид-формы VK',
        phone: fields.phone_number ?? fields.phone, formFields: fields,
        adId: o.ad_id ? String(o.ad_id) : undefined, at: new Date(),
      }]
    }
    return []
  },

  async sendText(ctx, text, buttons) {
    const links = (buttons ?? []).filter((b) => b.url)
    const keyboard = links.length
      ? JSON.stringify({ inline: true, buttons: links.map((b) => [{ action: { type: 'open_link', link: b.url, label: b.label.slice(0, 40) } }]) })
      : undefined
    const id = await vk(ctx.token, 'messages.send', {
      peer_id: ctx.to, message: text, random_id: Math.floor(Math.random() * 2 ** 31),
      ...(keyboard ? { keyboard } : {}),
    })
    return { externalId: String(id) }
  },

  async replyToComment(ctx, commentId, text) {
    const [postId, replyTo] = commentId.split(':')
    await vk(ctx.token, 'wall.createComment', {
      owner_id: -Number(ctx.channel.external_account_id), post_id: postId, from_group: Number(ctx.channel.external_account_id),
      reply_to_comment: replyTo, message: text,
    })
  },
}
