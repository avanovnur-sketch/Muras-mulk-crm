export type Network =
  | 'whatsapp' | 'instagram' | 'facebook' | 'telegram' | 'tiktok'
  | 'youtube' | 'threads' | 'vk' | 'ok' | 'website' | 'wazzup'

export type EventKind = 'message' | 'comment' | 'lead_form'

/**
 * Единый формат входящего события. Каждая соцсеть переводит свой вебхук в этот вид,
 * дальше всё (CRM, бот, распределение) работает одинаково для всех соцсетей.
 */
export interface InboundEvent {
  network: Network
  /** Пришло через посредника (Wazzup) — отвечать нужно через него же */
  via?: 'wazzup'
  kind: EventKind
  /** ID нашего аккаунта в соцсети: phone_number_id, page_id, ig_user_id, id бота, id сообщества */
  accountId: string
  /** ID человека в этой соцсети */
  externalUserId: string
  /** ID диалога (для личных сообщений), публикации (для комментариев) */
  threadId: string
  messageId: string
  username?: string
  displayName?: string
  text?: string
  /** Номер, который соцсеть передала явно (WhatsApp, кнопка «поделиться контактом», анкета) */
  phone?: string
  /** Для комментариев: ID комментария, чтобы ответить на него */
  commentId?: string
  postId?: string
  adId?: string
  campaignExternalId?: string
  campaignName?: string
  /** Поля анкеты из Lead Ads / формы сайта */
  formFields?: Record<string, string>
  at: Date
}

export interface ChannelRow {
  id: string
  type: Network
  name: string
  external_account_id: string | null
  settings: Record<string, unknown>
}

export interface SendContext {
  channel: ChannelRow
  /** Токен аккаунта из Vault */
  token: string
  /** Кому: ID человека / чата */
  to: string
  threadId?: string | null
}

export interface ReplyButton {
  label: string
  url?: string
  /** Telegram: кнопка «Поделиться номером» */
  requestContact?: boolean
}

export interface Connector {
  network: Network
  /** Что умеет соцсеть — от этого зависит поведение бота */
  caps: {
    directMessages: boolean
    comments: boolean
    leadForms: boolean
    /** Ответить в личку на комментарий (Instagram/Facebook private reply) */
    privateReplyToComment: boolean
  }
  /** Проверка подписи/секрета. Возвращает false — запрос отклоняем. */
  verify(req: Request, rawBody: string): Promise<boolean> | boolean
  /** Ответ на служебный запрос подтверждения (Meta hub.challenge, VK confirmation). */
  handshake?(req: Request, rawBody: string): Response | null
  /** Перевод вебхука в общий формат */
  parse(payload: unknown): InboundEvent[]
  /** Отправить личное сообщение */
  sendText?(ctx: SendContext, text: string, buttons?: ReplyButton[]): Promise<{ externalId?: string }>
  /** Публичный ответ под комментарием */
  replyToComment?(ctx: SendContext, commentId: string, text: string): Promise<void>
  /** Личное сообщение в ответ на комментарий */
  privateReply?(ctx: SendContext, commentId: string, text: string): Promise<void>
  /** Догрузить данные анкеты Lead Ads по ID */
  fetchLead?(ctx: Omit<SendContext, 'to'>, leadId: string): Promise<Partial<InboundEvent>>
}

export class ChannelError extends Error {
  constructor(message: string, public retryable = true) {
    super(message)
  }
}
