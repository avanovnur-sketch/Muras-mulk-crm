import crypto from 'node:crypto'
import type { Connector, InboundEvent } from './types'

/**
 * Сайт и онлайн-анкеты (Tilda, Taplink, свой сайт, Google Forms через вебхук).
 * POST /api/webhooks/website  заголовок x-form-key: WEBSITE_FORM_KEY
 * Тело: { name, phone, message?, city?, utm_source?, utm_campaign?, form? , ...любые поля }
 */
export const website: Connector = {
  network: 'website',
  caps: { directMessages: false, comments: false, leadForms: true, privateReplyToComment: false },

  verify(req) {
    const got = req.headers.get('x-form-key') ?? new URL(req.url).searchParams.get('key') ?? ''
    const exp = process.env.WEBSITE_FORM_KEY ?? ''
    return !!exp && got.length === exp.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(exp))
  },

  parse(p: any): InboundEvent[] {
    if (!p || (!p.phone && !p.Phone && !p.telefon)) return []
    const phone = String(p.phone ?? p.Phone ?? p.telefon)
    const fields: Record<string, string> = {}
    for (const [k, v] of Object.entries(p)) if (typeof v !== 'object') fields[k] = String(v)
    return [{
      network: 'website', kind: 'lead_form',
      accountId: String(p.site ?? 'site'),
      externalUserId: `phone:${phone.replace(/\D/g, '')}`,
      threadId: `form:${p.form ?? 'default'}`,
      messageId: crypto.createHash('sha1').update(JSON.stringify(p) + Date.now()).digest('hex'),
      displayName: p.name ?? p.Name,
      phone,
      text: p.message ?? p.comment ?? 'Заявка с сайта',
      campaignExternalId: p.utm_campaign,
      campaignName: p.utm_campaign,
      formFields: fields,
      at: new Date(),
    }]
  },
}
