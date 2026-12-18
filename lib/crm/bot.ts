import type { ReplyButton } from '../channels/types'
import { extractPhone, looksLikePhoneAttempt } from './phone'

import type { Lang } from './langs'
export type { Lang } from './langs'

const W = (words: string) => new RegExp(`(?<!\\p{L})(${words})(?!\\p{L})`, 'iu')
const KY_WORDS = W('саламатсызбы|кандайсыз|рахмат|ооба|жок|канча|батир|турат|сураныч')
const KK_WORDS = W('сәлеметсіз|сәлеметсізбе|рахмет|иә|жоқ|қанша|пәтер|бағасы')
const UZ_WORDS = W("assalomu|assalom|salom|rahmat|raxmat|qancha|kvartira|uy|narxi|narx|ha|yo'q|yoq|qanday|ipoteka|kerak")
const TR_WORDS = W('merhaba|selamlar|teşekkür|tesekkur|evet|hayır|hayir|daire|fiyat|fiyatı|kredi|konut|nasıl|nasil|ev')
const EN_WORDS = W('hello|hi|hey|good|price|mortgage|apartment|flat|house|how|much|yes|no|please|thanks|thank|want|need|buy|info|interested')

/**
 * Язык сообщения. Уверенно определяется по характерным буквам и словам.
 * Если признаков нет (номер, город, «да») — остаётся прежний язык клиента (fallback).
 */
export function detectLang(text?: string, fallback?: Lang): Lang {
  const t = (text ?? '').trim()
  if (!t) return fallback ?? 'ru'
  if (/[ўҳ]/i.test(t)) return 'uz'
  if (/[әғқұһі]/i.test(t) || KK_WORDS.test(t)) return 'kk'
  if (/[ңөү]/i.test(t) || KY_WORDS.test(t)) return 'ky'
  if (/[şğıİ]/.test(t) || TR_WORDS.test(t)) return 'tr'
  if (/[a-z][ʻ'‘’`]/i.test(t) && /\b(o|g)[ʻ'‘’`]/i.test(t) || UZ_WORDS.test(t)) return 'uz'
  if (EN_WORDS.test(t)) return 'en'
  if (fallback) return fallback
  if (/[а-яё]/i.test(t)) return 'ru'
  if (/[a-z]{2}/i.test(t)) return 'en'
  return 'ru'
}

const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim()

/** Основа слова, чтобы ловить падежи: «ипотека» → «ипоте» (ипотеку, ипотеки), «цена» → «цен» */
function stem(w: string) {
  if (w.length <= 3 || /^\d+$/.test(w)) return w
  return w.slice(0, w.length - (w.length >= 6 ? 2 : 1))
}

/** Ключевые слова в тексте с учётом падежей. Фраза совпадает, если все её слова есть в тексте. */
export function matchKeywords(text: string | undefined, words: { word: string }[]): string[] {
  if (!text) return []
  const tokens = norm(text).split(' ')
  const has = (w: string) => { const s = stem(w); return tokens.some((t) => t.startsWith(s)) }
  return [...new Set(words.map((w) => w.word.toLowerCase()).filter((kw) => norm(kw).split(' ').every(has)))]
}

/** Порядок вопросов анкеты (п.8 ТЗ) */
export const QUESTIONS = [
  'q_name', 'q_city', 'q_purchase_city', 'q_price',
  'q_down_payment', 'q_employment', 'q_term', 'q_time',
] as const
type Step = 'greeting' | 'q_phone' | 'q_phone_2' | 'q_phone_3' | 'q_consent' | (typeof QUESTIONS)[number] | 'done'

export interface BotInput {
  step: Step
  text?: string
  lang: Lang
  phoneKnown: boolean
  /** Канал умеет кнопку «Поделиться номером» (Telegram) */
  canRequestContact: boolean
  /** Ссылка на WhatsApp компании для кнопки */
  waLink?: string
  texts: Record<string, string> // уже на нужном языке
}

export interface BotOutput {
  replies: { text: string; buttons?: ReplyButton[] }[]
  nextStep: Step
  phone?: { e164: string; country?: string }
  clientPatch: Record<string, unknown>
  consent?: boolean
  optOut?: boolean
  finished?: boolean
}

const YES = /^(да|ооба|иә|ия|ha|xa|evet|yes|yeah|sure|ок|ok|okay|согласен|согласна|макул|келісемін|roziman|kabul|\+|конечно|👍)(?!\p{L})/iu
const NO = /^(нет|жок|жоқ|yo'q|yoq|hayır|hayir|no|не согласен|-)(?!\p{L})/iu
const STOP = /(?<!\p{L})(стоп|stop|unsubscribe|отписаться|не пишите|токтот|тоқтат|to'xtat|dur)(?!\p{L})/iu

const SEND_NUMBER: Record<Lang, string> = {
  ru: 'Отправить номер', ky: 'Номерди жөнөтүү', kk: 'Нөмірді жіберу', uz: 'Raqamni yuborish', en: 'Share my number', tr: 'Numaramı gönder',
}

function num(text?: string): number | undefined {
  if (!text) return
  const m = text.replace(/\s/g, '').replace(',', '.').match(/(\d+(?:\.\d+)?)(к|k|тыс|млн|m)?/i)
  if (!m) return
  let n = parseFloat(m[1])
  const suf = (m[2] ?? '').toLowerCase()
  if (suf === 'к' || suf === 'k' || suf === 'тыс') n *= 1000
  if (suf === 'млн' || suf === 'm') n *= 1_000_000
  return n
}

function answerToPatch(step: Step, text: string): Record<string, unknown> {
  const t = text.trim()
  switch (step) {
    case 'q_name': {
      const [first, ...rest] = t.split(/\s+/)
      return { first_name: first?.slice(0, 60), last_name: rest.join(' ').slice(0, 60) || null }
    }
    case 'q_city': {
      const parts = t.split(/[,/]/).map((s) => s.trim()).filter(Boolean)
      return parts.length > 1 ? { country: parts[0], city: parts[1] } : { city: t }
    }
    case 'q_purchase_city': return { purchase_city: t }
    case 'q_price': return { est_price: num(t) ?? null, needs: t }
    case 'q_down_payment': {
      const has = NO.test(t) ? false : (YES.test(t) || !!num(t))
      return { has_down_payment: has, down_payment_amount: has ? num(t) ?? null : null }
    }
    case 'q_employment': {
      const e = /неофиц|расмий эмес|серый|без оформ/i.test(t) ? 'unofficial'
        : /ип|самозан|бизнес|өз иш/i.test(t) ? 'self_employed'
        : /офиц|расмий|официально/i.test(t) ? 'official'
        : /не работ|иштебейм/i.test(t) ? 'none' : null
      return e ? { employment: e } : {}
    }
    case 'q_term': { const n = num(t); return n && n <= 30 ? { mortgage_term_years: Math.round(n) } : {} }
    case 'q_time': return { preferred_call_time: t }
    default: return {}
  }
}

/** Один шаг диалога бота. Ничего не пишет в базу — только решает, что ответить и что сохранить. */
export function botStep(input: BotInput): BotOutput {
  const { step, text, texts } = input
  const out: BotOutput = { replies: [], nextStep: step, clientPatch: {} }
  const say = (key: string, buttons?: ReplyButton[]) => texts[key] && out.replies.push({ text: texts[key], buttons })

  if (text && STOP.test(text)) {
    say('opt_out')
    return { ...out, optOut: true, nextStep: 'done', finished: true }
  }

  // Номер можно прислать в любой момент
  const phone = extractPhone(text)
  if (phone) out.phone = phone
  const phoneKnown = input.phoneKnown || !!phone

  const phoneButtons = (): ReplyButton[] => {
    const b: ReplyButton[] = []
    if (input.canRequestContact) b.push({ label: '📱 ' + SEND_NUMBER[input.lang], requestContact: true })
    else if (input.waLink && texts.wa_button) b.push({ label: texts.wa_button, url: input.waLink })
    return b
  }

  const askNextQuestion = (from: Step) => {
    const idx = from === 'q_consent' ? -1 : QUESTIONS.indexOf(from as any)
    const next = QUESTIONS[idx + 1]
    if (next) { say(next); out.nextStep = next }
    else { say('thanks'); out.nextStep = 'done'; out.finished = true }
  }

  switch (step) {
    case 'greeting': {
      if (phoneKnown) { say('greeting'); say('q_consent'); out.nextStep = 'q_consent' }
      else { say('greeting', phoneButtons()); out.nextStep = 'q_phone' }
      break
    }
    case 'q_phone':
    case 'q_phone_2':
    case 'q_phone_3': {
      if (phoneKnown) { say('q_consent'); out.nextStep = 'q_consent' }
      else if (looksLikePhoneAttempt(text)) say('q_phone_invalid', phoneButtons())
      // Номер обязателен: бот вежливо просит ещё 2 раза, дальше молчит — подключается менеджер
      else if (step === 'q_phone') { say('q_phone_again', phoneButtons()); out.nextStep = 'q_phone_2' }
      else if (step === 'q_phone_2') { say('q_phone_again', phoneButtons()); out.nextStep = 'q_phone_3' }
      break
    }
    case 'q_consent': {
      if (text && YES.test(text.trim())) { out.consent = true; askNextQuestion('q_consent') }
      else if (text && NO.test(text.trim())) { out.consent = false; say('thanks'); out.nextStep = 'done'; out.finished = true }
      else say('q_consent')
      break
    }
    case 'done': break
    default: {
      if (text) Object.assign(out.clientPatch, answerToPatch(step, text))
      askNextQuestion(step)
    }
  }
  return out
}
