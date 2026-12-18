import { notFound } from 'next/navigation'
import { NETWORK_INFO } from '@/lib/channels'
import type { Network } from '@/lib/channels/types'
import { fmtDate, fullName } from '@/lib/crm/format'
import { requireStaff, SEES_ALL } from '@/lib/crm/session'
import { Live } from '../../live'
import { addComment, addContract, addPayment, sendMessage, sendTemplate, transferClient, updateClient } from '../../actions'

export const dynamic = 'force-dynamic'

const EMPLOYMENT = { official: 'Официально', unofficial: 'Неофициально', self_employed: 'ИП / свой бизнес', none: 'Не работает' }

export default async function ClientCard({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ err?: string }> }) {
  const { id } = await params
  const { err } = await searchParams
  const { supabase, me } = await requireStaff()

  const { data: c } = await supabase.from('clients')
    .select('*, pipeline_stages(name_ru), profiles!clients_manager_id_fkey(full_name), campaigns:first_campaign_id(name)')
    .eq('id', id).single()
  if (!c) notFound()

  const [{ data: convs }, { data: msgs }, { data: idents }, { data: leads }, { data: comments }, { data: history }, { data: stages }, { data: reasons }, { data: managers }, { data: contracts }] = await Promise.all([
    supabase.from('conversations').select('id, channel_type, external_thread_id, bot_active, last_message_at').eq('client_id', id).order('last_message_at', { ascending: false }),
    supabase.from('messages').select('id, conversation_id, direction, sender, body, created_at, status, profiles(full_name)').eq('client_id', id).order('created_at').limit(500),
    supabase.from('client_identities').select('channel_type, username, display_name').eq('client_id', id),
    supabase.from('leads').select('channel_type, source_kind, text, matched_keywords, is_repeat, created_at, campaigns(name)').eq('client_id', id).order('created_at', { ascending: false }),
    supabase.from('client_comments').select('body, created_at, profiles(full_name)').eq('client_id', id).order('created_at', { ascending: false }),
    supabase.from('stage_history').select('changed_at, to:pipeline_stages!stage_history_to_stage_id_fkey(name_ru), profiles(full_name)').eq('client_id', id).order('changed_at', { ascending: false }),
    supabase.from('pipeline_stages').select('id, name_ru').eq('is_active', true).order('sort_order'),
    supabase.from('refusal_reasons').select('id, name_ru').eq('is_active', true),
    supabase.from('profiles').select('id, full_name').eq('is_active', true).in('role', ['manager', 'online_manager', 'call_center', 'sales_head']),
    supabase.from('contracts').select('id, number, amount, currency, signed_at, payments(amount, currency, paid_at, is_first)').eq('client_id', id).order('signed_at'),
  ])
  const today = new Date(Date.now() + 6 * 3.6e6).toISOString().slice(0, 10)
  const { data: tplSetting } = await supabase.from('settings').select('value').eq('key', 'wa_welcome_template').maybeSingle()
  const waWindowClosed = !c.last_inbound_at || Date.now() - new Date(c.last_inbound_at).getTime() > 24 * 3.6e6

  const canTransfer = SEES_ALL.includes(me.role) && me.role !== 'auditor' && me.role !== 'marketer'
  const readOnly = me.role === 'auditor'

  return (
    <div className="space-y-4">
      <Live table="messages" filter={`client_id=eq.${c.id}`} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-xs text-stone-400">Клиент № {c.public_no}</div>
          <h1 className="text-2xl font-semibold">{fullName(c)}</h1>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {idents?.map((i, k) => {
              const n = NETWORK_INFO[i.channel_type as Network]
              return <span key={k} className="badge text-white" style={{ background: n?.color }}>{n?.title}{i.username ? ` @${i.username}` : ''}</span>
            })}
          </div>
        </div>
        <div className="text-right text-sm">
          <div className="text-lg font-medium">{c.phone_e164 ?? 'Номер не получен'}</div>
          {c.phone_e164 && <a className="text-brand underline" href={`https://wa.me/${c.phone_e164.replace('+', '')}`} target="_blank">Открыть в WhatsApp</a>}
          <div className="text-stone-500">Менеджер: {(c as any).profiles?.full_name ?? '—'}</div>
          {c.opted_out_at && <div className="badge mt-1 bg-red-100 text-red-700">Отказался от сообщений</div>}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
        {/* Переписка */}
        <section className="space-y-4">
          {convs?.length ? convs.map((cv) => {
            const n = NETWORK_INFO[cv.channel_type as Network]
            const list = (msgs ?? []).filter((m) => m.conversation_id === cv.id)
            const isComments = cv.external_thread_id?.startsWith('post:')
            return (
              <div key={cv.id} className="card">
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-2 font-medium">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: n?.color }} />
                    {n?.title} {isComments ? '· комментарии' : '· личные сообщения'}
                  </div>
                  {cv.bot_active && !isComments && <span className="badge bg-amber-100 text-amber-800">отвечает бот</span>}
                </div>
                <div className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
                  {list.map((m: any) => (
                    <div key={m.id} className={`flex ${m.direction === 'out' ? 'justify-end' : ''}`}>
                      <div className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm ${m.direction === 'out' ? (m.sender === 'bot' ? 'bg-amber-50' : 'bg-brand text-white') : 'bg-stone-100'}`}>
                        <div className="whitespace-pre-wrap">{m.body}</div>
                        <div className={`mt-0.5 text-[10px] ${m.direction === 'out' && m.sender !== 'bot' ? 'text-white/70' : 'text-stone-400'}`}>
                          {m.sender === 'bot' ? 'Бот · ' : m.profiles?.full_name ? m.profiles.full_name + ' · ' : ''}{fmtDate(m.created_at)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                {!isComments && !readOnly && (
                  <form action={sendMessage} className="mt-3 flex gap-2">
                    <input type="hidden" name="conversation_id" value={cv.id} />
                    <input name="text" className="input" placeholder={`Ответить в ${n?.title}…`} autoComplete="off" />
                    <button className="btn">Отправить</button>
                  </form>
                )}
                {!isComments && !readOnly && cv.channel_type === 'whatsapp' && (
                  <details className="mt-2" open={waWindowClosed}>
                    <summary className="cursor-pointer text-xs text-stone-500">
                      {waWindowClosed ? '⚠️ Клиент молчит больше 24 часов — в WhatsApp можно отправить только шаблон' : 'Отправить шаблон WhatsApp'}
                    </summary>
                    <form action={sendTemplate} className="mt-2 grid gap-2 sm:grid-cols-[1fr_90px_1fr_auto]">
                      <input type="hidden" name="conversation_id" value={cv.id} />
                      <input name="template" required defaultValue={String(tplSetting?.value ?? '')} placeholder="название шаблона" className="input" />
                      <select name="lang" className="input" defaultValue="ru"><option value="ru">ru</option><option value="ky">ky</option><option value="kk">kk</option><option value="uz">uz</option><option value="en">en</option><option value="tr">tr</option></select>
                      <input name="params" placeholder="параметры через ;" className="input" />
                      <button className="btn-ghost">Отправить шаблон</button>
                    </form>
                  </details>
                )}
              </div>
            )
          }) : <div className="card text-sm text-stone-500">Переписки пока нет</div>}

          <div className="card">
            <h2 className="mb-2 font-semibold">Обращения</h2>
            <ul className="space-y-2 text-sm">
              {leads?.map((l: any, i) => (
                <li key={i} className="border-b border-stone-100 pb-2">
                  <span className="font-medium">{NETWORK_INFO[l.channel_type as Network]?.title}</span>
                  <span className="text-stone-500"> · {l.source_kind} · {fmtDate(l.created_at)}{l.is_repeat ? ' · повторное' : ''}</span>
                  {l.campaigns?.name && <div className="text-xs text-stone-500">Кампания: {l.campaigns.name}</div>}
                  {l.text && <div className="text-stone-700">{l.text}</div>}
                  {!!l.matched_keywords?.length && <div className="text-xs text-brand">ключевые слова: {l.matched_keywords.join(', ')}</div>}
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Анкета и управление */}
        <aside className="space-y-4">
          <form action={updateClient} className="card space-y-3">
            <input type="hidden" name="id" value={c.id} />
            <h2 className="font-semibold">Карточка</h2>
            <div className="grid grid-cols-2 gap-2">
              <F label="Этап"><select name="stage_id" defaultValue={c.stage_id ?? ''} className="input">{stages?.map((s) => <option key={s.id} value={s.id}>{s.name_ru}</option>)}</select></F>
              <F label="Причина отказа"><select name="refusal_reason_id" defaultValue={c.refusal_reason_id ?? ''} className="input"><option value="">—</option>{reasons?.map((r) => <option key={r.id} value={r.id}>{r.name_ru}</option>)}</select></F>
              <F label="Имя"><input name="first_name" defaultValue={c.first_name ?? ''} className="input" /></F>
              <F label="Фамилия"><input name="last_name" defaultValue={c.last_name ?? ''} className="input" /></F>
              <F label="Страна"><input name="country" defaultValue={c.country ?? ''} className="input" /></F>
              <F label="Город проживания"><input name="city" defaultValue={c.city ?? ''} className="input" /></F>
              <F label="Город покупки"><input name="purchase_city" defaultValue={c.purchase_city ?? ''} className="input" /></F>
              <F label="Квартира / дом"><input name="property_type" defaultValue={c.property_type ?? ''} className="input" /></F>
              <F label="Стоимость, $"><input name="est_price" type="number" defaultValue={c.est_price ?? ''} className="input" /></F>
              <F label="Взнос, $"><input name="down_payment_amount" type="number" defaultValue={c.down_payment_amount ?? ''} className="input" /></F>
              <F label="Работа"><select name="employment" defaultValue={c.employment ?? ''} className="input"><option value="">—</option>{Object.entries(EMPLOYMENT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></F>
              <F label="Срок, лет"><input name="mortgage_term_years" type="number" defaultValue={c.mortgage_term_years ?? ''} className="input" /></F>
              <F label="Удобное время"><input name="preferred_call_time" defaultValue={c.preferred_call_time ?? ''} className="input" /></F>
              <F label="След. контакт"><input name="next_contact_at" type="datetime-local" defaultValue={c.next_contact_at ? new Date(new Date(c.next_contact_at).getTime() + 6 * 3.6e6).toISOString().slice(0, 16) : ''} className="input" /></F>
            </div>
            <F label="Потребности"><textarea name="needs" defaultValue={c.needs ?? ''} rows={3} className="input" /></F>
            <F label="Результат"><input name="result" defaultValue={c.result ?? ''} className="input" /></F>
            <div className="text-xs text-stone-500">
              Источник: {NETWORK_INFO[c.first_channel as Network]?.title ?? '—'}{(c as any).campaigns?.name ? ` · ${(c as any).campaigns.name}` : ''} · {fmtDate(c.created_at)}<br />
              Согласие на обработку данных: {c.consent_data_at ? fmtDate(c.consent_data_at) : 'нет'}
            </div>
            {!readOnly && <button className="btn w-full justify-center">Сохранить</button>}
          </form>

          {canTransfer && (
            <form action={transferClient} className="card flex gap-2">
              <input type="hidden" name="client_id" value={c.id} />
              <select name="manager_id" required className="input" defaultValue="">
                <option value="" disabled>Передать менеджеру…</option>
                {managers?.map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}
              </select>
              <button className="btn-ghost" disabled={!managers?.length} title={managers?.length ? '' : 'Сначала добавьте менеджеров на странице «Сотрудники»'}>Передать</button>
            </form>
          )}


          <div className="card space-y-2">
            <h2 className="font-semibold">Договоры и оплаты</h2>
            {contracts?.map((k: any) => (
              <div key={k.id} className="rounded-lg border border-stone-200 p-2 text-sm">
                <div className="font-medium">№ {k.number ?? '—'} · {k.amount ? `${Number(k.amount).toLocaleString('ru-RU')} ${k.currency}` : ''} · {k.signed_at}</div>
                <ul className="text-xs text-stone-600">
                  {k.payments?.map((p: any, i: number) => <li key={i}>{p.is_first ? 'Первая оплата' : 'Оплата'}: {Number(p.amount).toLocaleString('ru-RU')} {p.currency} · {p.paid_at}</li>)}
                </ul>
                {!readOnly && (
                  <form action={addPayment} className="mt-1 flex gap-1">
                    <input type="hidden" name="client_id" value={c.id} /><input type="hidden" name="contract_id" value={k.id} />
                    <input name="amount" type="number" step="0.01" required placeholder="Оплата" className="input py-1 text-xs" />
                    <input name="paid_at" type="date" defaultValue={today} required className="input py-1 text-xs" />
                    <button className="btn-ghost px-2 py-1 text-xs">+</button>
                  </form>
                )}
              </div>
            ))}
            {!readOnly && (
              <form action={addContract} className="grid grid-cols-2 gap-1">
                <input type="hidden" name="client_id" value={c.id} />
                <input name="number" placeholder="№ договора" className="input py-1 text-xs" />
                <input name="amount" type="number" step="0.01" placeholder="Сумма" className="input py-1 text-xs" />
                <select name="currency" className="input py-1 text-xs" defaultValue="USD"><option>USD</option><option>KGS</option><option>RUB</option><option>KZT</option></select>
                <input name="signed_at" type="date" defaultValue={today} required className="input py-1 text-xs" />
                <button className="btn col-span-2 justify-center py-1 text-xs">Добавить договор</button>
              </form>
            )}
          </div>
          <div className="card space-y-2">
            <h2 className="font-semibold">Комментарии</h2>
            {!readOnly && (
              <form action={addComment} className="flex gap-2">
                <input type="hidden" name="client_id" value={c.id} />
                <input name="body" className="input" placeholder="Заметка…" />
                <button className="btn-ghost">+</button>
              </form>
            )}
            {comments?.map((cm: any, i) => (
              <div key={i} className="text-sm"><div>{cm.body}</div><div className="text-xs text-stone-400">{cm.profiles?.full_name} · {fmtDate(cm.created_at)}</div></div>
            ))}
          </div>

          <div className="card">
            <h2 className="mb-2 font-semibold">История этапов</h2>
            <ul className="space-y-1 text-sm">
              {history?.map((h: any, i) => <li key={i}>{h.to?.name_ru} <span className="text-xs text-stone-400">· {h.profiles?.full_name ?? 'система'} · {fmtDate(h.changed_at)}</span></li>)}
            </ul>
          </div>
        </aside>
      </div>
    </div>
  )
}

function F({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block"><span className="label">{label}</span>{children}</label>
}
