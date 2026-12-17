import { redirect } from 'next/navigation'
import { requireStaff, SETTINGS_ROLES } from '@/lib/crm/session'
import { addKeyword, removeKeyword, saveBotText } from '../actions'

export const dynamic = 'force-dynamic'

const TITLES: Record<string, string> = {
  greeting: 'Приветствие', comment_reply: 'Ответ под комментарием', comment_reply_link: 'Ответ под комментарием (со ссылкой на WhatsApp)',
  ask_phone_invalid: 'Неверный номер', ask_consent: 'Согласие на обработку данных',
  ask_name: 'Вопрос: имя', ask_city: 'Вопрос: страна и город', ask_purchase_city: 'Вопрос: город покупки',
  ask_price: 'Вопрос: стоимость', ask_down_payment: 'Вопрос: первоначальный взнос', ask_employment: 'Вопрос: работа',
  ask_term: 'Вопрос: срок ипотеки', ask_time: 'Вопрос: удобное время', thanks: 'Завершение', wa_button: 'Кнопка WhatsApp', opt_out: 'Отписка',
}

export default async function BotPage() {
  const { supabase, me } = await requireStaff()
  if (!SETTINGS_ROLES.includes(me.role)) redirect('/')
  const [{ data: texts }, { data: words }] = await Promise.all([
    supabase.from('bot_texts').select('key, lang, body'),
    supabase.from('bot_keywords').select('id, word, lang').order('word'),
  ])
  const keys = Object.keys(TITLES)

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Чат-бот</h1>

      <section className="card space-y-3">
        <h2 className="font-semibold">Ключевые слова в комментариях</h2>
        <p className="text-sm text-stone-500">Если комментарий содержит одно из слов — бот отвечает и создаёт заявку.</p>
        {(['ru', 'ky'] as const).map((lang) => (
          <div key={lang}>
            <div className="label">{lang === 'ru' ? 'Русский' : 'Кыргызский'}</div>
            <div className="flex flex-wrap gap-1.5">
              {words?.filter((w) => w.lang === lang).map((w) => (
                <form key={w.id} action={removeKeyword} className="badge gap-1 bg-brand-soft text-brand">
                  <input type="hidden" name="id" value={w.id} />{w.word}<button title="Удалить">×</button>
                </form>
              ))}
              <form action={addKeyword} className="flex gap-1">
                <input type="hidden" name="lang" value={lang} />
                <input name="word" placeholder="новое слово" className="input w-36 py-1 text-xs" />
                <button className="btn-ghost px-2 py-1 text-xs">+</button>
              </form>
            </div>
          </div>
        ))}
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold">Тексты бота</h2>
        {keys.map((k) => (
          <div key={k} className="card">
            <div className="mb-2 text-sm font-medium">{TITLES[k]}</div>
            <div className="grid gap-3 md:grid-cols-2">
              {(['ru', 'ky'] as const).map((lang) => (
                <form key={lang} action={saveBotText} className="space-y-1">
                  <input type="hidden" name="key" value={k} />
                  <input type="hidden" name="lang" value={lang} />
                  <div className="label">{lang === 'ru' ? 'RU' : 'KG'}</div>
                  <textarea name="body" rows={3} className="input" defaultValue={texts?.find((t) => t.key === k && t.lang === lang)?.body ?? ''} />
                  <button className="btn-ghost text-xs">Сохранить</button>
                </form>
              ))}
            </div>
          </div>
        ))}
      </section>
    </div>
  )
}
