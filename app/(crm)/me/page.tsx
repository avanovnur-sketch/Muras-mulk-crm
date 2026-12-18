import Link from 'next/link'
import { NETWORK_INFO } from '@/lib/channels'
import type { Network } from '@/lib/channels/types'
import { fmtDate, fullName } from '@/lib/crm/format'
import { money, resolvePeriod } from '@/lib/crm/period'
import { Live } from '../live'
import { requireStaff } from '@/lib/crm/session'

export const dynamic = 'force-dynamic'

/** Личный кабинет менеджера (п.12) */
export default async function MyCabinet() {
  const { supabase, me } = await requireStaff()
  const { from, to } = resolvePeriod({ p: 'month' })
  const endOfToday = new Date(new Date(Date.now() + 6 * 3.6e6).toISOString().slice(0, 10) + 'T23:59:59+06:00').toISOString()

  const [waiting, todayContacts, recent, kpi, notif] = await Promise.all([
    // назначены, но менеджер ещё не ответил
    supabase.from('assignments').select('assigned_at, clients(id, public_no, first_name, last_name, phone_e164, first_channel)')
      .eq('manager_id', me.id).is('first_response_at', null).is('closed_at', null).order('assigned_at'),
    supabase.from('clients').select('id, public_no, first_name, last_name, phone_e164, next_contact_at, pipeline_stages(name_ru)')
      .eq('manager_id', me.id).lte('next_contact_at', endOfToday).order('next_contact_at').limit(30),
    supabase.from('clients').select('id, public_no, first_name, last_name, phone_e164, first_channel, last_inbound_at, pipeline_stages(name_ru)')
      .eq('manager_id', me.id).order('last_inbound_at', { ascending: false, nullsFirst: false }).limit(15),
    supabase.rpc('report_managers', { p_from: from.toISOString(), p_to: to.toISOString() }),
    supabase.from('notifications').select('id, title, body, created_at, client_id').eq('user_id', me.id).is('read_at', null).order('created_at', { ascending: false }).limit(10),
  ])
  const my = ((kpi.data ?? []) as any[]).find((r) => r.manager_id === me.id)

  return (
    <div className="space-y-6">
      <Live table="clients" />
      <h1 className="text-2xl font-semibold">Мой кабинет</h1>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
        <S label="Клиентов за месяц" v={my?.received ?? 0} />
        <S label="Консультации" v={my?.consultations ?? 0} />
        <S label="Приглашения" v={my?.invited ?? 0} />
        <S label="Договоры" v={my?.contracts ?? 0} sub={my?.plan_contracts ? `план ${my.plan_contracts} · ${my.plan_pct}%` : 'план не задан'} />
        <S label="Ответ, мин" v={my?.avg_response_min ?? '—'} warn={Number(my?.avg_response_min) > 5} />
        <S label="Бонус" v={money(my?.bonus ?? 0)} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card">
          <h2 className="mb-2 font-semibold text-red-700">Ждут ответа ({waiting.data?.length ?? 0})</h2>
          <ul className="divide-y divide-stone-100 text-sm">
            {waiting.data?.map((a: any) => (
              <li key={a.clients.id} className="flex items-center justify-between py-2">
                <Link href={`/clients/${a.clients.id}`} className="font-medium hover:underline">{fullName(a.clients)}</Link>
                <span className="text-xs text-stone-500">{NETWORK_INFO[a.clients.first_channel as Network]?.title} · с {fmtDate(a.assigned_at)}</span>
              </li>
            ))}
            {!waiting.data?.length && <li className="py-2 text-stone-500">Все клиенты обработаны 👍</li>}
          </ul>
        </section>

        <section className="card">
          <h2 className="mb-2 font-semibold">Контакты на сегодня</h2>
          <ul className="divide-y divide-stone-100 text-sm">
            {todayContacts.data?.map((c: any) => (
              <li key={c.id} className="flex items-center justify-between py-2">
                <Link href={`/clients/${c.id}`} className="font-medium hover:underline">{fullName(c)}</Link>
                <span className={`text-xs ${new Date(c.next_contact_at) < new Date() ? 'text-red-600' : 'text-stone-500'}`}>{c.pipeline_stages?.name_ru} · {fmtDate(c.next_contact_at)}</span>
              </li>
            ))}
            {!todayContacts.data?.length && <li className="py-2 text-stone-500">Запланированных контактов нет</li>}
          </ul>
        </section>

        <section className="card">
          <h2 className="mb-2 font-semibold">Последние сообщения</h2>
          <ul className="divide-y divide-stone-100 text-sm">
            {recent.data?.map((c: any) => (
              <li key={c.id} className="flex items-center justify-between py-2">
                <Link href={`/clients/${c.id}`} className="font-medium hover:underline">{fullName(c)}</Link>
                <span className="text-xs text-stone-500">{c.pipeline_stages?.name_ru} · {fmtDate(c.last_inbound_at)}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="card">
          <div className="mb-2 flex items-center justify-between"><h2 className="font-semibold">Уведомления</h2><Link href="/notifications" className="text-sm text-brand underline">все</Link></div>
          <ul className="space-y-2 text-sm">
            {notif.data?.map((n) => (
              <li key={n.id}>{n.client_id ? <Link href={`/clients/${n.client_id}`} className="font-medium hover:underline">{n.title}</Link> : <span className="font-medium">{n.title}</span>}
                {n.body && <span className="text-stone-600"> — {n.body}</span>}<div className="text-xs text-stone-400">{fmtDate(n.created_at)}</div></li>
            ))}
            {!notif.data?.length && <li className="text-stone-500">Новых нет</li>}
          </ul>
        </section>
      </div>
    </div>
  )
}

function S({ label, v, sub, warn }: { label: string; v: React.ReactNode; sub?: string; warn?: boolean }) {
  return <div className="card p-3"><div className="text-[11px] uppercase tracking-wide text-stone-500">{label}</div><div className={`mt-0.5 text-2xl font-semibold ${warn ? 'text-red-600' : ''}`}>{v}</div>{sub && <div className="text-xs text-stone-500">{sub}</div>}</div>
}
