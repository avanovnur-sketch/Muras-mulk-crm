import { graph, metaHandshake, verifyMetaSignature } from './meta-common'
import type { Connector, InboundEvent } from './types'

/**
 * WhatsApp Business Platform (Cloud API).
 * Вебхук: поле "messages" в приложении Meta. Аккаунт = phone_number_id.
 * Важно: свободный текст можно отправить только в течение 24 часов после последнего
 * сообщения клиента. Позже — только одобренным шаблоном (sendTemplate).
 */
export const whatsapp: Connector & {
  sendTemplate(ctx: Parameters<NonNullable<Connector['sendText']>>[0], name: string, lang: string, params?: string[]): Promise<{ externalId?: string }>
} = {
  network: 'whatsapp',
  caps: { directMessages: true, comments: false, leadForms: false, privateReplyToComment: false },

  verify: (req, raw) => verifyMetaSignature(req, raw),
  handshake: (req) => metaHandshake(req),

  parse(payload: any): InboundEvent[] {
    const out: InboundEvent[] = []
    for (const entry of payload?.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const v = change.value ?? {}
        const accountId = String(v.metadata?.phone_number_id ?? '')
        const names = new Map<string, string>((v.contacts ?? []).map((c: any) => [c.wa_id, c.profile?.name]))
        for (const m of v.messages ?? []) {
          const text =
            m.text?.body ??
            m.button?.text ??
            m.interactive?.button_reply?.title ??
            m.interactive?.list_reply?.title ??
            (m.contacts?.[0]?.phones?.[0]?.phone ? `Контакт: ${m.contacts[0].phones[0].phone}` : undefined) ??
            `[${m.type}]`
          out.push({
            network: 'whatsapp',
            kind: 'message',
            accountId,
            externalUserId: String(m.from),
            threadId: String(m.from),
            messageId: String(m.id),
            displayName: names.get(m.from),
            text,
            // В WhatsApp номер клиента известен всегда — это его wa_id
            phone: '+' + String(m.from),
            // Переход из рекламы «Click to WhatsApp»
            adId: m.referral?.source_type === 'ad' ? m.referral?.source_id : undefined,
            postId: m.referral?.source_type === 'post' ? m.referral?.source_id : undefined,
            at: new Date(Number(m.timestamp) * 1000),
          })
        }
      }
    }
    return out
  },

  async sendText(ctx, text, buttons) {
    const phoneNumberId = ctx.channel.external_account_id
    const body: any = buttons?.some((b) => !b.url)
      ? {
          messaging_product: 'whatsapp', to: ctx.to, type: 'interactive',
          interactive: {
            type: 'button', body: { text },
            action: { buttons: buttons.filter((b) => !b.url).slice(0, 3).map((b, i) => ({ type: 'reply', reply: { id: `b${i}`, title: b.label.slice(0, 20) } })) },
          },
        }
      : { messaging_product: 'whatsapp', to: ctx.to, type: 'text', text: { body: text, preview_url: false } }
    const r = await graph(`${phoneNumberId}/messages`, ctx.token, { body })
    return { externalId: r?.messages?.[0]?.id }
  },

  async sendTemplate(ctx, name, lang, params = []) {
    const r = await graph(`${ctx.channel.external_account_id}/messages`, ctx.token, {
      body: {
        messaging_product: 'whatsapp', to: ctx.to, type: 'template',
        template: {
          name, language: { code: lang },
          components: params.length ? [{ type: 'body', parameters: params.map((p) => ({ type: 'text', text: p })) }] : [],
        },
      },
    })
    return { externalId: r?.messages?.[0]?.id }
  },
}
