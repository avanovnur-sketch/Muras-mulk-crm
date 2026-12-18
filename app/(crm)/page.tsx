import Link from 'next/link'
import { NETWORK_INFO } from '@/lib/channels'
import type { Network } from '@/lib/channels/types'
import { redirect } from 'next/navigation'
import { requireStaff, SEES_ALL } from '@/lib/crm/session'

export const dynamic = 'force-dynamic'

const PERIODS = { day: 'Сегодня', week: '7 дней', month: '30 дней' } as const

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ p?: keyof typeof PERIODS }> }) {
  const { supabase, me } = await requireStaff()
  if (!SEES_ALL.includes(me.role)) redirect('/me')
  const p = (await searchParams).p ?? 'day'
  const days = p === 'day' ? 0 : p === 'week' ? 7 : 30
  const since = new Date()
  if (days === 0) since.setHours(0, 0, 0, 0)
  else since.setDate(since.getDate() - days)
  const iso = since.toISOString()

  const [leads, stages, unassigned, noReply] = await Promise.all([
    supabase.from('leads').select('channel_type, phone_captured, is_repeat').gte('created_at', iso),
    supabase.from('clients').select('stage_id, pipeline_stages(name_ru, sort_order, is_extra)').is('deleted_at', null),
    supabase.from('clients').select('id', { count: 'exact', head: true }).is('manager_id', null).not('phone_e164', 'is', null),
    supabase.from('assignments').select('id', { count: 'exact', head: true }).is('first_response_at', null).is('closed_at', null),
  ])

  const byNet = new Map<string, { leads: number; phones: number }>()
  for (const l of leads.data ?? []) {
    const r = byNet.get(l.channel_type) ?? { leads: 0, phones: 0 }
    r.leads++
    if (l.phone_captured) r.phones++
    byNet.set(l.channel_type, r)
  }
  const total = leads.data?.length ?? 0
  const phones = (leads.data ?? []).filter((l) => l.phone_captured).length

  const funnel = new Map<string, { n: number; order: number }>()
  for (const c of stages.data ?? []) {
    const s = c.pipeline_stages as unknown as { name_ru: string; sort_order: number } | null
    if (!s) continue
    const r = funnel.get(s.name_ru) ?? { n: 0, order: s.sort_order }
    r.n++
    funnel.set(s.name_ru, r)
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Панель руководителя</h1>
        <div className="flex gap-1">
          {Object.entries(PERIODS).map(([k, v]) => (
            <Link key={k} href={`/?p=${k}`} className={k === p ? 'btn' : 'btn-ghost'}>{v}</Link>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Лиды" value={total} />
        <Stat label="Получено номеров" value={phones} sub={total ? `${Math.round((phones / total) * 100)}% конверсия` : undefined} />
        <Stat label="Без менеджера" value={unassigned.count ?? 0} warn={!!unassigned.count} />
        <Stat label="Ждут ответа" value={noReply.count ?? 0} warn={!!noReply.count} />
      </div>

      <section className="card">
        <h2 className="mb-3 font-semibold">Заявки по соцсетям</h2>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          {(Object.keys(NETWORK_INFO) as Network[]).filter((x) => x !== 'wazzup').map((n) => {
            const r = byNet.get(n) ?? { leads: 0, phones: 0 }
            return (
              <div key={n} className="rounded-lg border border-stone-200 p-3">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: NETWORK_INFO[n].color }} />
                  {NETWORK_INFO[n].title}
                </div>
                <div className="mt-1 text-2xl font-semibold">{r.leads}</div>
                <div className="text-xs text-stone-500">номеров: {r.phones}</div>
              </div>
            )
          })}
        </div>
      </section>

      <section className="card">
        <h2 className="mb-3 font-semibold">Воронка (все клиенты)</h2>
        <div className="space-y-1.5">
          {[...funnel.entries()].sort((a, b) => a[1].order - b[1].order).map(([name, { n }]) => {
            const max = Math.max(...[...funnel.values()].map((x) => x.n), 1)
            return (
              <div key={name} className="flex items-center gap-3 text-sm">
                <div className="w-48 shrink-0 text-stone-600">{name}</div>
                <div className="h-5 flex-1 rounded bg-stone-100">
                  <div className="h-5 rounded bg-brand" style={{ width: `${(n / max) * 100}%` }} />
                </div>
                <div className="w-10 text-right font-medium">{n}</div>
              </div>
            )
          })}
          {funnel.size === 0 && <p className="text-sm text-stone-500">Пока нет клиентов. Подключите соцсети на странице «Соцсети».</p>}
        </div>
      </section>
    </div>
  )
}

function Stat({ label, value, sub, warn }: { label: string; value: number; sub?: string; warn?: boolean }) {
  return (
    <div className="card">
      <div className="text-xs uppercase tracking-wide text-stone-500">{label}</div>
      <div className={`mt-1 text-3xl font-semibold ${warn ? 'text-red-600' : ''}`}>{value}</div>
      {sub && <div className="text-xs text-stone-500">{sub}</div>}
    </div>
  )
}
