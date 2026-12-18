import { facebook } from './facebook'
import { instagram } from './instagram'
import { ok } from './ok'
import { telegram } from './telegram'
import { threads } from './threads'
import { tiktok } from './tiktok'
import type { Connector, Network } from './types'
import { vkConnector } from './vk'
import { website } from './website'
import { whatsapp } from './whatsapp'
import { youtube } from './youtube'
import { wazzup } from './wazzup'

/** Все соцсети. Чтобы добавить новую — написать коннектор и добавить сюда. */
export const connectors: Record<Network, Connector> = {
  whatsapp, instagram, facebook, telegram, tiktok, youtube, threads, vk: vkConnector, ok, website, wazzup,
}

export const NETWORK_INFO: Record<Network, { title: string; color: string; what: string }> = {
  whatsapp:  { title: 'WhatsApp',       color: '#25D366', what: 'Сообщения, переходы из рекламы' },
  instagram: { title: 'Instagram',      color: '#E1306C', what: 'Direct, комментарии, Lead Ads' },
  facebook:  { title: 'Facebook',       color: '#1877F2', what: 'Messenger, комментарии, Lead Ads' },
  telegram:  { title: 'Telegram',       color: '#229ED9', what: 'Бот, комментарии в группе, кнопка номера' },
  tiktok:    { title: 'TikTok',         color: '#111111', what: 'Lead Ads, комментарии; сообщения — по доступу' },
  youtube:   { title: 'YouTube',        color: '#FF0000', what: 'Комментарии под видео' },
  threads:   { title: 'Threads',        color: '#000000', what: 'Ответы под постами' },
  vk:        { title: 'ВКонтакте',      color: '#0077FF', what: 'Сообщения, комментарии, лид-формы' },
  ok:        { title: 'Одноклассники',  color: '#EE8208', what: 'Сообщения группы' },
  website:   { title: 'Сайт / анкеты',  color: '#6B7280', what: 'Формы на сайте, Tilda, Taplink' },
  wazzup:    { title: 'Wazzup (Instagram, WhatsApp)', color: '#7B4DFF', what: 'Instagram и WhatsApp без регистрации в Meta — подключение кнопкой в Wazzup' },
}

export function isNetwork(x: string): x is Network {
  return x in connectors
}
