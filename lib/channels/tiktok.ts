import crypto from 'node:crypto'
import type { Connector, InboundEvent } from './types'
import { ChannelError } from './types'

/**
 * TikTok Business.
 *  - Lead Ads (Instant Form): вебхук «lead» из TikTok Ads Manager / Business API — работает для рекламы.
 *  - Комментарии под видео аккаунта: Business API (business/comment/list, comment/reply).
 *  - Личные сообщения: Business Messaging API выдаётся по заявке и не во всех странах.
 * ВАЖНО: форматы и доступ проверяются после одобрения приложения TikTok (см. примечание ТЗ).
 * Разбор написан по документации TikTok for Business; поля сверим на тестовом вебхуке.
 */
const API = 'https://business-api.tiktok.com/open_api/v1.3'

async function tt(token: string, path: string, body?: unknown) {
  const res = await fetch(`${API}/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Access-Token': token, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const j = await res.json().catch(() => ({}))
  if (j.code !== 0) throw new ChannelError(`TikTok: ${j.message ?? res.status}`, res.status >= 500)
  return j.data
}

export const tiktok: Connector & { listComments(ctx: { channel: any; token: string }): Promise<InboundEvent[]> } = {
  network: 'tiktok',
  caps: { directMessages: true, comments: true, leadForms: true, privateReplyToComment: false },

  verify(req, raw) {
    const secret = process.env.TIKTOK_APP_SECRET
    const sig = req.headers.get('tiktok-signature') || ''
    if (!secret || !sig) return false
    // формат: t=<timestamp>,s=<hmac>
    const parts = Object.fromEntries(sig.split(',').map((x) => x.split('=') as [string, string]))
    const expected = crypto.createHmac('sha256', secret).update(`${parts.t}.${raw}`).digest('hex')
    return !!parts.s && parts.s.length === expected.length && crypto.timingSafeEqual(Buffer.from(parts.s), Buffer.from(expected))
  },

  parse(p: any): InboundEvent[] {
    const out: InboundEvent[] = []
    const ev = p?.event ?? p?.type
    const d = typeof p?.content === 'string' ? safeJson(p.content) : (p?.data ?? p?.content ?? {})
    if (/lead/i.test(ev ?? '')) {
      const fields: Record<string, string> = {}
      for (const f of d.fields ?? d.lead_data ?? []) fields[f.name ?? f.field_name] = f.value ?? f.field_value
      out.push({
        network: 'tiktok', kind: 'lead_form',
        accountId: String(d.advertiser_id ?? p.user_openid ?? ''),
        externalUserId: `lead:${d.lead_id}`, threadId: `form:${d.form_id ?? ''}`,
        messageId: String(d.lead_id), text: 'Заявка из TikTok Lead Ads',
        phone: fields.phone_number ?? fields.phone, displayName: fields.name ?? fields.full_name,
        formFields: fields, adId: d.ad_id ? String(d.ad_id) : undefined,
        campaignExternalId: d.campaign_id ? String(d.campaign_id) : undefined,
        at: new Date(),
      })
    } else if (/message/i.test(ev ?? '')) {
      out.push({
        network: 'tiktok', kind: 'message',
        accountId: String(p.user_openid ?? d.business_id ?? ''),
        externalUserId: String(d.from_user_id ?? d.sender?.id ?? d.conversation_id),
        threadId: String(d.conversation_id ?? d.from_user_id),
        messageId: String(d.message_id ?? `${d.conversation_id}:${p.create_time}`),
        text: d.text ?? d.message?.text ?? '[вложение]',
        at: new Date((p.create_time ?? Date.now() / 1000) * 1000),
      })
    } else if (/comment/i.test(ev ?? '')) {
      out.push({
        network: 'tiktok', kind: 'comment',
        accountId: String(p.user_openid ?? ''),
        externalUserId: String(d.user_id ?? d.username), username: d.username,
        threadId: String(d.video_id), messageId: String(d.comment_id),
        commentId: `${d.video_id}:${d.comment_id}`, postId: String(d.video_id),
        text: d.text, at: new Date((p.create_time ?? Date.now() / 1000) * 1000),
      })
    }
    return out
  },

  async sendText(ctx, text) {
    const d = await tt(ctx.token, 'business/message/send/', {
      business_id: ctx.channel.external_account_id,
      recipient_type: 'CONVERSATION', recipient: ctx.threadId ?? ctx.to,
      message_type: 'TEXT', text: { body: text },
    })
    return { externalId: d?.message_id }
  },

  async replyToComment(ctx, commentId, text) {
    const [videoId, cid] = commentId.split(':')
    await tt(ctx.token, 'business/comment/reply/create/', {
      business_id: ctx.channel.external_account_id, video_id: videoId, comment_id: cid, text,
    })
  },

  /** Если вебхуков на комментарии нет — опрашиваем раз в несколько минут (см. /api/cron) */
  async listComments(ctx) {
    const vids = await tt(ctx.token, `business/video/list/?business_id=${ctx.channel.external_account_id}&fields=["item_id"]`)
    const out: InboundEvent[] = []
    for (const v of (vids?.videos ?? []).slice(0, 10)) {
      const c = await tt(ctx.token, `business/comment/list/?business_id=${ctx.channel.external_account_id}&video_id=${v.item_id}`)
      for (const cm of c?.comments ?? []) {
        if (cm.owner) continue
        out.push({
          network: 'tiktok', kind: 'comment', accountId: ctx.channel.external_account_id,
          externalUserId: String(cm.user_id ?? cm.username), username: cm.username,
          threadId: String(v.item_id), messageId: String(cm.comment_id),
          commentId: `${v.item_id}:${cm.comment_id}`, postId: String(v.item_id), text: cm.text,
          at: new Date((cm.create_time ?? Date.now() / 1000) * 1000),
        })
      }
    }
    return out
  },
}

function safeJson(s: string) { try { return JSON.parse(s) } catch { return {} } }
