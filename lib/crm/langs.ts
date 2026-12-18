/** Языки бота. Новый язык: добавить сюда, в enum lang_code и тексты в bot_texts */
export const LANGS = [
  { code: 'ru', title: 'Русский', short: 'RU' },
  { code: 'ky', title: 'Кыргызский', short: 'KG' },
  { code: 'kk', title: 'Казахский', short: 'KZ' },
  { code: 'uz', title: 'Узбекский', short: 'UZ' },
  { code: 'en', title: 'Английский', short: 'EN' },
  { code: 'tr', title: 'Турецкий', short: 'TR' },
] as const
export type Lang = (typeof LANGS)[number]['code']
export const isLang = (x: unknown): x is Lang => LANGS.some((l) => l.code === x)
