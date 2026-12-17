import { graph, metaHandshake, verifyMetaSignature } from './meta-common'
import type { Connector, InboundEvent } from './types'

/**
 * Threads (Meta). Личных сообщений через API нет — только ответы под постами.
 * Вебхук: поле "replies". Отвечаем публично и зовём в WhatsApp.
 * У Threads отдельное приложение и свой секрет — THREADS_APP_SECRET (если не задан, берётся META_APP_SECRET).
 */
const BASE = () => `https://graph.threads.net/${process.env.META_GRAPH_VERSION || 'v1.0'}`

export const threads: Connector = {
  network: 'threads',
  caps: { directMessages: false, comments: true, leadForms: false, privateReplyToComment: false },

  verify: (req, raw) => verifyMetaSignature(req, raw, process.env.THREADS_APP_SECRET || process.env.META_APP_SECRET),
  handshake: (req) => metaHandshake(req),

  parse(payload: any): InboundEvent[] {
    const out: InboundEvent[] = []
    for (const v of payload?.values ?? []) {
      const r = v.value ?? v
      if (!r?.id || !r?.username) continue
      out.push({
        network: 'threads',
        kind: 'comment',
        accountId: String(payload.app_id ?? r.root_post?.owner_id ?? ''),
        externalUserId: String(r.username),
        username: r.username,
        threadId: String(r.root_post?.id ?? r.replied_to?.id ?? r.id),
        messageId: String(r.id),
        commentId: String(r.id),
        postId: r.root_post?.id ? String(r.root_post.id) : undefined,
        text: r.text,
        at: new Date(r.timestamp ?? Date.now()),
      })
    }
    return out
  },

  async replyToComment(ctx, commentId, text) {
    const userId = ctx.channel.external_account_id
    const created = await graph(`${userId}/threads`, ctx.token, {
      base: BASE(), body: { media_type: 'TEXT', text, reply_to_id: commentId },
    })
    await graph(`${userId}/threads_publish`, ctx.token, { base: BASE(), body: { creation_id: created.id } })
  },
}
