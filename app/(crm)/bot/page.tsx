import { redirect } from 'next/navigation'
import { requireStaff, SETTINGS_ROLES } from '@/lib/crm/session'
import { addKeyword, removeKeyword, saveBotText, saveSetting } from '../actions'

export const dynamic = 'force-dynamic'

const TITLES: Record<string, string> = {
  greeting: 'Приветствие', comment_reply: 'Ответ под комментарием', comment_reply_link: 'Ответ под комментарием (со ссылкой на WhatsApp)',
  q_phone_again: 'Повторная просьба оставить номер (если клиент написал без номера)', q_phone_invalid: 'Неверный номер', q_consent: 'Согласие на обработку данных',
  q_name: 'Вопрос: имя', q_city: 'Вопрос: страна и город', q_purchase_city: 'Вопрос: город покупки',
  q_price: 'Вопрос: стоимость', q_down_payment: 'Вопрос: первоначальный взнос', q_employment: 'Вопрос: работа',
  q_term: 'Вопрос: срок ипотеки', q_time: 'Вопрос: удобное время', thanks: 'Завершение', wa_button: 'Кнопка WhatsApp', opt_out: 'Отписка',
}

export default async function BotPage() {
  const { supabase, me } = await requireStaff()
  if (!SETTINGS_ROLES.includes(me.role)) redirect('/')
  const [{ data: texts }, { data: words }, { data: settings }] = await Promise.all([
    supabase.from('bot_texts').select('key, lang, body'),
    supabase.from('bot_keywords').select('id, word, lang').order('word'),
    supabase.from('settings').select('key, value'),
  ])
  const setting = (k: string) => { const v = settings?.find((s) => s.key === k)?.value; return v == null ? '' : String(v) }
  const SETTINGS: [string, string, string][] = [
    ['company_whatsapp', 'Номер WhatsApp компании (для кнопки)', '+996 XXX XXX XXX'],
    ['wa_welcome_template', 'Шаблон WhatsApp для первого сообщения', 'название одобренного шаблона'],
    ['sla_reminder_minutes', 'Напоминание менеджеру, мин', '5'],
    ['sla_escalation_minutes', 'Уведомление руководителю, мин', '15'],
    ['sla_auto_transfer', 'Передавать другому менеджеру (true/false)', 'true'],
    ['export_max_rows', 'Максимум строк в выгрузке Excel', '1000'],
  ]
  const keys = Object.keys(TITLES)

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Чат-бот и настройки</h1>

      <section className="card grid gap-3 md:grid-cols-2">
        {SETTINGS.map(([k, label, ph]) => (
          <form key={k} action={saveSetting} className="flex items-end gap-2">
            <input type="hidden" name="key" value={k} />
            <label className="flex-1"><span className="label">{label}</span><input name="value" defaultValue={setting(k)} placeholder={ph} className="input" /></label>
            <button className="btn-ghost">OK</button>
          </form>
        ))}
      </section>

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
