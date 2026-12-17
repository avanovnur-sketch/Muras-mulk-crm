import { graph, metaHandshake, parseMessaging, verifyMetaSignature } from './meta-common'
import type { Connector, InboundEvent, SendContext } from './types'

/**
 * Instagram Business (Direct + комментарии под постами, Reels и рекламой).
 * Вебхуки: object = "instagram", поля messages, comments.
 * Подключение двумя способами (channels.settings.api):
 *  - "instagram_login": токен Instagram, запросы на graph.instagram.com/{ig_id}
 *  - "facebook_login" (по умолчанию): токен страницы Facebook, запросы на /{page_id}
 * Lead Ads из Instagram приходят через вебхук страницы Facebook (leadgen).
 */
function target(ctx: SendContext) {
  const s = ctx.channel.settings as { api?: string; page_id?: string }
  if (s.api === 'instagram_login') {
    return { path: `${ctx.channel.external_account_id}/messages`, base: `https://graph.instagram.com/${process.env.META_GRAPH_VERSION || 'v23.0'}` }
  }
  return { path: `${s.page_id ?? ctx.channel.external_account_id}/messages`, base: undefined }
}

export const instagram: Connector = {
  network: 'instagram',
  caps: { directMessages: true, comments: true, leadForms: true, privateReplyToComment: true },

  // «Вход через Instagram» подписывает вебхуки секретом Instagram-приложения, «вход через Facebook» — секретом Meta
  verify: (req, raw) =>
    (!!process.env.INSTAGRAM_APP_SECRET && verifyMetaSignature(req, raw, process.env.INSTAGRAM_APP_SECRET)) || verifyMetaSignature(req, raw),
  handshake: (req) => metaHandshake(req),

  parse(payload: any): InboundEvent[] {
    if (payload?.object !== 'instagram') return []
    const out: InboundEvent[] = []
    for (const entry of payload.entry ?? []) {
      out.push(...parseMessaging('instagram', entry))
      for (const ch of entry.changes ?? []) {
        if (ch.field !== 'comments' && ch.field !== 'live_comments') continue
        const v = ch.value
        // свои ответы не обрабатываем
        if (!v?.from?.id || String(v.from.id) === String(entry.id)) continue
        out.push({
          network: 'instagram',
          kind: 'comment',
          accountId: String(entry.id),
          externalUserId: String(v.from.id),
          username: v.from.username,
          threadId: String(v.media?.id ?? v.id),
          messageId: String(v.id),
          commentId: String(v.id),
          postId: v.media?.id ? String(v.media.id) : undefined,
          adId: v.media?.ad_id,
          text: v.text,
          at: new Date((entry.time ?? Date.now() / 1000) * 1000),
        })
      }
    }
    return out
  },

  async sendText(ctx, text, buttons) {
    const t = target(ctx)
    const urlButtons = (buttons ?? []).filter((b) => b.url)
    const message = urlButtons.length
      ? {
          attachment: {
            type: 'template',
            payload: {
              template_type: 'button', text,
              buttons: urlButtons.slice(0, 3).map((b) => ({ type: 'web_url', url: b.url, title: b.label.slice(0, 20) })),
            },
          },
        }
      : { text }
    const r = await graph(t.path, ctx.token, { base: t.base, body: { recipient: { id: ctx.to }, message } })
    return { externalId: r?.message_id }
  },

  async privateReply(ctx, commentId, text) {
    const t = target(ctx)
    await graph(t.path, ctx.token, { base: t.base, body: { recipient: { comment_id: commentId }, message: { text } } })
  },

  async replyToComment(ctx, commentId, text) {
    const s = ctx.channel.settings as { api?: string }
    const base = s.api === 'instagram_login' ? `https://graph.instagram.com/${process.env.META_GRAPH_VERSION || 'v23.0'}` : undefined
    await graph(`${commentId}/replies`, ctx.token, { base, body: { message: text } })
  },
}
