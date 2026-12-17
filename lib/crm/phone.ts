import { findPhoneNumbersInText, parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/max'

const DEFAULT_ORDER: CountryCode[] = ['KG', 'RU', 'KZ', 'UZ', 'TJ']

export interface PhoneResult { e164: string; country?: string }

/** Приводит номер к международному формату +996... Поддерживает KG, RU, KZ и любые страны с кодом «+». */
export function normalizePhone(raw: string, defaultCountry: CountryCode = 'KG'): PhoneResult | null {
  if (!raw) return null
  let s = raw.trim().replace(/[^\d+]/g, '')
  if (!s) return null
  if (s.startsWith('00')) s = '+' + s.slice(2)
  // 996555..., 7701..., 8 (RU) без плюса
  if (!s.startsWith('+')) {
    if (/^996\d{9}$/.test(s)) s = '+' + s
    else if (/^7\d{10}$/.test(s)) s = '+' + s
    else if (/^8\d{10}$/.test(s)) s = '+7' + s.slice(1)
  }
  const tries = s.startsWith('+') ? [undefined] : [defaultCountry, ...DEFAULT_ORDER.filter((c) => c !== defaultCountry)]
  for (const c of tries) {
    const p = parsePhoneNumberFromString(s, c as CountryCode | undefined)
    if (p && p.isValid()) return { e164: p.number, country: p.country }
  }
  return null
}

/** Ищет номер телефона в свободном тексте сообщения/комментария. */
export function extractPhone(text: string | undefined, defaultCountry: CountryCode = 'KG'): PhoneResult | null {
  if (!text) return null
  for (const c of [defaultCountry, ...DEFAULT_ORDER.filter((x) => x !== defaultCountry)]) {
    const found = findPhoneNumbersInText(text, c)
    const ok = found.find((f) => f.number.isValid())
    if (ok) return { e164: ok.number.number, country: ok.number.country }
  }
  // «0555 12 34 56», «+996 (555) 123-456» с разными разделителями
  const m = text.match(/(?:\+|00)?\d[\d\s()\-.]{7,}\d/)
  return m ? normalizePhone(m[0], defaultCountry) : null
}

/** В тексте есть цифры, похожие на попытку ввести номер, но номер неверный */
export function looksLikePhoneAttempt(text?: string) {
  return !!text && (text.match(/\d/g)?.length ?? 0) >= 6
}
