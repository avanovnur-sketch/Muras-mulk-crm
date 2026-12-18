import { whatsapp } from '../lib/channels/whatsapp'
import { instagram } from '../lib/channels/instagram'
import { facebook } from '../lib/channels/facebook'
import { telegram } from '../lib/channels/telegram'
import { vkConnector } from '../lib/channels/vk'
import { website } from '../lib/channels/website'
import { extractPhone, normalizePhone } from '../lib/crm/phone'
import { botStep, detectLang, matchKeywords } from '../lib/crm/bot'

let fail = 0
const eq = (name: string, got: any, exp: any) => { const ok = JSON.stringify(got) === JSON.stringify(exp); if (!ok) fail++; console.log(ok ? '✓' : '✗', name, ok ? '' : `got=${JSON.stringify(got)} exp=${JSON.stringify(exp)}`) }

// телефоны
eq('KG local 0555', normalizePhone('0555 123 456')?.e164, '+996555123456')
eq('KG 996 no plus', normalizePhone('996700123456')?.e164, '+996700123456')
eq('RU 8', normalizePhone('8 916 123-45-67')?.e164, '+79161234567')
eq('KZ +7 7xx', normalizePhone('+7 701 123 4567')?.country, 'KZ')
eq('in text', extractPhone('мой номер 0700 12 34 56 звоните')?.e164, '+996700123456')
eq('no phone', extractPhone('сколько стоит квартира на 10 лет'), null)

// ключевые слова / язык
const kw = [{ word: 'ипотека' }, { word: 'цена' }, { word: 'как купить' }, { word: 'батир' }]
eq('keywords', matchKeywords('Здравствуйте! Какая цена? Хочу ипотека', kw), ['ипотека', 'цена'])
eq('kw phrase', matchKeywords('а как купить?', kw), ['как купить'])
eq('kw падежи', matchKeywords('Здравствуйте, хочу ипотеку. Какую цену дадите?', kw), ['ипотека', 'цена'])
eq('kw батирди', matchKeywords('Батирди кантип алса болот', kw), ['батир'])
eq('kw фраза падежи', matchKeywords('Сколько нужно первоначального взноса', [{ word: 'первоначальный взнос' }]), ['первоначальный взнос'])
eq('kw нет', matchKeywords('Красивое фото!', kw), [])
eq('lang ky', detectLang('Саламатсызбы, батир канча турат?'), 'ky')
eq('lang ru', detectLang('Сколько стоит?'), 'ru')
eq('lang kk', detectLang('Сәлеметсіз бе, пәтер қанша тұрады?'), 'kk')
eq('lang uz', detectLang("Assalomu alaykum, kvartira narxi qancha?"), 'uz')
eq('lang uz cyr', detectLang('Ассалому алайкум, уй нархи қанча? Ўзбекча'), 'uz')
eq('lang en', detectLang('Hello, how much is the mortgage?'), 'en')
eq('lang tr', detectLang('Merhaba, daire fiyatı nedir?'), 'tr')
eq('lang keep ky on city', detectLang('Бишкек', 'ky'), 'ky')
eq('lang keep en on number', detectLang('+996700123456', 'en'), 'en')

// WhatsApp
const wa = whatsapp.parse({ entry: [{ changes: [{ value: { metadata: { phone_number_id: 'PN1' }, contacts: [{ wa_id: '996555123456', profile: { name: 'Айбек' } }], messages: [{ from: '996555123456', id: 'wamid.1', timestamp: '1700000000', type: 'text', text: { body: 'Салам' }, referral: { source_type: 'ad', source_id: 'AD9' } }] } }] }] })
eq('wa', [wa[0].phone, wa[0].displayName, wa[0].adId, wa[0].accountId], ['+996555123456', 'Айбек', 'AD9', 'PN1'])

// Instagram DM + comment
const ig = instagram.parse({ object: 'instagram', entry: [{ id: 'IG1', time: 1700000000, messaging: [{ sender: { id: 'U1' }, recipient: { id: 'IG1' }, timestamp: 1700000000000, message: { mid: 'm1', text: 'ипотека?' } }], changes: [{ field: 'comments', value: { id: 'C1', text: 'цена?', from: { id: 'U2', username: 'aida' }, media: { id: 'MED1' } } }] }] })
eq('ig', ig.map((e) => [e.kind, e.externalUserId, e.commentId ?? null]), [['message', 'U1', null], ['comment', 'U2', 'C1']])

// Facebook leadgen + comment
const fb = facebook.parse({ object: 'page', entry: [{ id: 'P1', time: 1, changes: [{ field: 'leadgen', value: { leadgen_id: 'L1', page_id: 'P1', form_id: 'F1', ad_id: 'A1' } }, { field: 'feed', value: { item: 'comment', verb: 'add', comment_id: 'C9', post_id: 'P1_2', message: 'информация', from: { id: 'U5', name: 'Нурлан Б' } } }] }] })
eq('fb', fb.map((e) => [e.kind, e.messageId]), [['lead_form', 'L1'], ['comment', 'C9']])

// Telegram contact
const tg = telegram.parse({ __bot: '123', message: { message_id: 5, date: 1700000000, chat: { id: 42, type: 'private' }, from: { id: 42, first_name: 'Аза' }, contact: { phone_number: '+996555000111', user_id: 42 } } })
eq('tg', [tg[0].phone, tg[0].accountId, tg[0].kind], ['+996555000111', '123', 'message'])

// VK
const vk = vkConnector.parse({ type: 'message_new', group_id: 77, object: { message: { from_id: 9, peer_id: 9, id: 3, text: 'дом', date: 1700000000 } } })
eq('vk', [vk[0].externalUserId, vk[0].accountId], ['9', '77'])

// сайт
const site = website.parse({ name: 'Бакыт', phone: '0555 111 222', utm_campaign: 'winter' })
eq('site', [site[0].phone, site[0].campaignExternalId, site[0].kind], ['0555 111 222', 'winter', 'lead_form'])

// бот
const T = { greeting: 'G', q_consent: 'C', q_name: 'N', q_city: 'CITY', q_phone_invalid: 'BAD', thanks: 'T', wa_button: 'WA', opt_out: 'OUT', q_purchase_city: 'PC', q_price: 'P', q_down_payment: 'D', q_employment: 'E', q_term: 'TERM', q_time: 'TIME' }
const base = { lang: 'ru' as const, canRequestContact: false, waLink: 'https://wa.me/996', texts: T }
let r = botStep({ ...base, step: 'greeting', text: 'привет', phoneKnown: false })
eq('bot greet', [r.replies.map((x) => x.text), r.nextStep, r.replies[0].buttons?.[0]?.url], [['G'], 'q_phone', 'https://wa.me/996'])
const T2 = { ...T, q_phone_again: 'AGAIN' }
r = botStep({ ...base, texts: T2, step: 'q_phone', text: 'а сколько стоит?', phoneKnown: false })
eq('bot настаивает 1', [r.replies[0]?.text, r.nextStep], ['AGAIN', 'q_phone_2'])
r = botStep({ ...base, texts: T2, step: 'q_phone_2', text: 'просто скажите цену', phoneKnown: false })
eq('bot настаивает 2', [r.replies[0]?.text, r.nextStep], ['AGAIN', 'q_phone_3'])
r = botStep({ ...base, texts: T2, step: 'q_phone_3', text: 'ну?', phoneKnown: false })
eq('bot потом молчит', [r.replies.length, r.nextStep], [0, 'q_phone_3'])
r = botStep({ ...base, texts: T2, step: 'q_phone_3', text: 'ладно 0700 11 22 33', phoneKnown: false })
eq('bot номер после напоминаний', [r.phone?.e164, r.nextStep], ['+996700112233', 'q_consent'])
r = botStep({ ...base, step: 'q_phone', text: '12345678', phoneKnown: false })
eq('bot bad phone', [r.replies[0]?.text, r.nextStep], ['BAD', 'q_phone'])
r = botStep({ ...base, step: 'q_phone', text: '0555123456', phoneKnown: false })
eq('bot phone ok', [r.phone?.e164, r.nextStep], ['+996555123456', 'q_consent'])
r = botStep({ ...base, step: 'q_consent', text: 'Да', phoneKnown: true })
eq('bot consent', [r.consent, r.nextStep, r.replies[0].text], [true, 'q_name', 'N'])
r = botStep({ ...base, step: 'q_name', text: 'Айгуль Асанова', phoneKnown: true })
eq('bot name', [r.clientPatch, r.nextStep], [{ first_name: 'Айгуль', last_name: 'Асанова' }, 'q_city'])
r = botStep({ ...base, step: 'q_down_payment', text: 'да, 15 тыс', phoneKnown: true })
eq('bot down', r.clientPatch, { has_down_payment: true, down_payment_amount: 15000 })
r = botStep({ ...base, step: 'q_employment', text: 'неофициально', phoneKnown: true })
eq('bot employment', r.clientPatch, { employment: 'unofficial' })
r = botStep({ ...base, step: 'q_time', text: 'после 18', phoneKnown: true })
eq('bot finish', [r.finished, r.nextStep, r.replies[0].text], [true, 'done', 'T'])
r = botStep({ ...base, step: 'q_city', text: 'стоп', phoneKnown: true })
eq('bot stop', [r.optOut, r.replies[0].text], [true, 'OUT'])
r = botStep({ ...base, step: 'greeting', text: 'салам', phoneKnown: true, canRequestContact: true })
eq('bot greet wa', r.replies.map((x) => x.text), ['G', 'C'])

console.log(fail ? `\n${fail} FAILED` : '\nALL PASSED')
process.exit(fail ? 1 : 0)

// Wazzup
import { wazzup as wzc } from '../lib/channels/wazzup'
{
  const evs = wzc.parse({ messages: [
    { messageId: 'm1', channelId: 'c1', chatType: 'instagram', chatId: 'aidana_99', dateTime: '2026-12-18T10:00:00.000', type: 'text', status: 'inbound', text: 'Здравствуйте', isEcho: false, contact: { name: 'Айдана' } },
    { messageId: 'm2', channelId: 'c2', chatType: 'whatsapp', chatId: '996700123456', type: 'text', status: 'inbound', text: 'Салам', isEcho: false, contact: { name: 'Бек' } },
    { messageId: 'm3', channelId: 'c1', chatType: 'instagram', chatId: 'aidana_99', type: 'text', status: 'sent', text: 'ответ', isEcho: true },
  ] })
  eq('wz count', evs.length, 2)
  eq('wz ig network', evs[0].network, 'instagram')
  eq('wz ig thread', evs[0].threadId, 'c1:instagram:aidana_99')
  eq('wz via', evs[0].via, 'wazzup')
  eq('wz wa phone', evs[1].phone, '+996700123456')
  eq('wz test ping', wzc.parse({ test: true }).length, 0)
}
