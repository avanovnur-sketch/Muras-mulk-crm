import { graph, metaHandshake, parseMessaging, verifyMetaSignature } from './meta-common'
import type { Connector, InboundEvent } from './types'

/**
 * Facebook Page: Messenger, комментарии на странице (feed) и Lead Ads (leadgen).
 * Вебхуки: object = "page", поля messages, feed, leadgen. Аккаунт = page_id.
 * Lead Ads из Instagram тоже приходят сюда (форма привязана к странице).
 */
export const facebook: Connector = {
  network: 'facebook',
  caps: { directMessages: true, comments: true, leadForms: true, privateReplyToComment: true },

  verify: (req, raw) => verifyMetaSignature(req, raw),
  handshake: (req) => metaHandshake(req),

  parse(payload: any): InboundEvent[] {
    if (payload?.object !== 'page') return []
    const out: InboundEvent[] = []
    for (const entry of payload.entry ?? []) {
      out.push(...parseMessaging('facebook', entry))
      for (const ch of entry.changes ?? []) {
        const v = ch.value ?? {}
        if (ch.field === 'feed' && v.item === 'comment' && v.verb === 'add' && v.from?.id && String(v.from.id) !== String(entry.id)) {
          out.push({
            network: 'facebook',
            kind: 'comment',
            accountId: String(entry.id),
            externalUserId: String(v.from.id),
            displayName: v.from.name,
            threadId: String(v.post_id),
            messageId: String(v.comment_id),
            commentId: String(v.comment_id),
            postId: String(v.post_id),
            text: v.message,
            at: new Date((v.created_time ?? entry.time ?? Date.now() / 1000) * 1000),
          })
        }
        if (ch.field === 'leadgen') {
          // Сами ответы анкеты догружаются через fetchLead (нужен токен страницы)
          out.push({
            network: 'facebook',
            kind: 'lead_form',
            accountId: String(v.page_id ?? entry.id),
            externalUserId: `lead:${v.leadgen_id}`,
            threadId: `form:${v.form_id}`,
            messageId: String(v.leadgen_id),
            adId: v.ad_id ? String(v.ad_id) : undefined,
            campaignExternalId: v.campaign_id ? String(v.campaign_id) : undefined,
            text: 'Заявка из рекламной формы',
            at: new Date((v.created_time ?? Date.now() / 1000) * 1000),
          })
        }
      }
    }
    return out
  },

  async fetchLead(ctx, leadId) {
    const r = await graph(`${leadId}?fields=field_data,ad_id,ad_name,campaign_id,campaign_name,form_id,platform`, ctx.token)
    const fields: Record<string, string> = {}
    for (const f of r.field_data ?? []) fields[f.name] = (f.values ?? []).join(', ')
    const phone = fields.phone_number ?? fields.phone ?? Object.entries(fields).find(([k]) => /phone|номер|телефон/i.test(k))?.[1]
    const name = fields.full_name ?? [fields.first_name, fields.last_name].filter(Boolean).join(' ')
    return {
      phone,
      displayName: name || undefined,
      formFields: fields,
      adId: r.ad_id,
      campaignExternalId: r.campaign_id,
      campaignName: r.campaign_name,
      // platform: "ig" — заявка пришла из Instagram
      network: r.platform === 'ig' ? 'instagram' : 'facebook',
    }
  },

  async sendText(ctx, text, buttons) {
    const urlButtons = (buttons ?? []).filter((b) => b.url)
    const message = urlButtons.length
      ? { attachment: { type: 'template', payload: { template_type: 'button', text, buttons: urlButtons.slice(0, 3).map((b) => ({ type: 'web_url', url: b.url, title: b.label.slice(0, 20) })) } } }
      : { text }
    const r = await graph(`${ctx.channel.external_account_id}/messages`, ctx.token, {
      body: { recipient: { id: ctx.to }, messaging_type: 'RESPONSE', message },
    })
    return { externalId: r?.message_id }
  },

  async privateReply(ctx, commentId, text) {
    await graph(`${ctx.channel.external_account_id}/messages`, ctx.token, {
      body: { recipient: { comment_id: commentId }, message: { text } },
    })
  },

  async replyToComment(ctx, commentId, text) {
    await graph(`${commentId}/comments`, ctx.token, { body: { message: text } })
  },
}
