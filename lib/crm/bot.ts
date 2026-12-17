import type { ReplyButton } from '../channels/types'
import { extractPhone, looksLikePhoneAttempt } from './phone'

export type Lang = 'ru' | 'ky'

/** Определение языка: характерные кыргызские буквы ң ө ү и частые слова */
export function detectLang(text?: string, fallback: Lang = 'ru'): Lang {
  if (!text) return fallback
  if (/[ңөү]/i.test(text) || /(?<!\p{L})(саламатсызбы|салам|кандай|рахмат|ооба|жок|канча|батир)(?!\p{L})/iu.test(text)) return 'ky'
  return /[а-яё]/i.test(text) ? 'ru' : fallback
}

export function matchKeywords(text: string | undefined, words: { word: string }[]): string[] {
  if (!text) return []
  const t = ' ' + text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ') + ' '
  return [...new Set(words.map((w) => w.word.toLowerCase()).filter((w) => t.includes(' ' + w + ' ') || t.includes(' ' + w)))]
}

/** Порядок вопросов анкеты (п.8 ТЗ) */
export const QUESTIONS = [
  'ask_name', 'ask_city', 'ask_purchase_city', 'ask_price',
  'ask_down_payment', 'ask_employment', 'ask_term', 'ask_time',
] as const
type Step = 'greeting' | 'ask_phone' | 'ask_consent' | (typeof QUESTIONS)[number] | 'done'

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

const YES = /^(да|ооба|yes|ок|ok|согласен|согласна|макул|\+|конечно)(?!\p{L})/iu
const NO = /^(нет|жок|no|не согласен|-)(?!\p{L})/iu
const STOP = /(?<!\p{L})(стоп|stop|отписаться|не пишите|токтот)(?!\p{L})/iu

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
    case 'ask_name': {
      const [first, ...rest] = t.split(/\s+/)
      return { first_name: first?.slice(0, 60), last_name: rest.join(' ').slice(0, 60) || null }
    }
    case 'ask_city': {
      const parts = t.split(/[,/]/).map((s) => s.trim()).filter(Boolean)
      return parts.length > 1 ? { country: parts[0], city: parts[1] } : { city: t }
    }
    case 'ask_purchase_city': return { purchase_city: t }
    case 'ask_price': return { est_price: num(t) ?? null, needs: t }
    case 'ask_down_payment': {
      const has = NO.test(t) ? false : (YES.test(t) || !!num(t))
      return { has_down_payment: has, down_payment_amount: has ? num(t) ?? null : null }
    }
    case 'ask_employment': {
      const e = /неофиц|расмий эмес|серый|без оформ/i.test(t) ? 'unofficial'
        : /ип|самозан|бизнес|өз иш/i.test(t) ? 'self_employed'
        : /офиц|расмий|официально/i.test(t) ? 'official'
        : /не работ|иштебейм/i.test(t) ? 'none' : null
      return e ? { employment: e } : {}
    }
    case 'ask_term': { const n = num(t); return n && n <= 30 ? { mortgage_term_years: Math.round(n) } : {} }
    case 'ask_time': return { preferred_call_time: t }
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
    if (input.canRequestContact) b.push({ label: '📱 ' + (input.lang === 'ky' ? 'Номерди жөнөтүү' : 'Отправить номер'), requestContact: true })
    else if (input.waLink && texts.wa_button) b.push({ label: texts.wa_button, url: input.waLink })
    return b
  }

  const askNextQuestion = (from: Step) => {
    const idx = from === 'ask_consent' ? -1 : QUESTIONS.indexOf(from as any)
    const next = QUESTIONS[idx + 1]
    if (next) { say(next); out.nextStep = next }
    else { say('thanks'); out.nextStep = 'done'; out.finished = true }
  }

  switch (step) {
    case 'greeting': {
      if (phoneKnown) { say('greeting'); say('ask_consent'); out.nextStep = 'ask_consent' }
      else { say('greeting', phoneButtons()); out.nextStep = 'ask_phone' }
      break
    }
    case 'ask_phone': {
      if (phoneKnown) { say('ask_consent'); out.nextStep = 'ask_consent' }
      else if (looksLikePhoneAttempt(text)) say('ask_phone_invalid', phoneButtons())
      // иначе молчим — сообщение увидит менеджер, бот не спамит
      break
    }
    case 'ask_consent': {
      if (text && YES.test(text.trim())) { out.consent = true; askNextQuestion('ask_consent') }
      else if (text && NO.test(text.trim())) { out.consent = false; say('thanks'); out.nextStep = 'done'; out.finished = true }
      else say('ask_consent')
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
