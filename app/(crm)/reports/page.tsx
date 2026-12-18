import { redirect } from 'next/navigation'
import { NETWORK_INFO } from '@/lib/channels'
import type { Network } from '@/lib/channels/types'
import { money, n0, pct, resolvePeriod } from '@/lib/crm/period'
import { requireStaff, SEES_ALL } from '@/lib/crm/session'
import { addSpend } from '../actions'
import { PeriodPicker } from '../period-picker'

export const dynamic = 'force-dynamic'

type SP = { p?: string; from?: string; to?: string }

export default async function ReportsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams
  const { supabase, me } = await requireStaff()
  if (!SEES_ALL.includes(me.role)) redirect('/me')
  const { from, to, preset } = resolvePeriod(sp)
  const args = { p_from: from.toISOString(), p_to: to.toISOString() }

  const [{ data: ch }, { data: camps }, { data: allCamps }] = await Promise.all([
    supabase.rpc('report_channels', args),
    supabase.rpc('report_campaigns', args),
    supabase.from('campaigns').select('id, name, channel_type').order('created_at', { ascending: false }).limit(200),
  ])
  const rows = (ch ?? []) as any[]
  const sum = (k: string) => rows.reduce((a, r) => a + Number(r[k] ?? 0), 0)
  const T = {
    leads: sum('leads'), phones: sum('phones'), consultations: sum('consultations'), visits: sum('visits'),
    contracts: sum('contracts'), refusals: sum('refusals'), revenue: sum('revenue'), spend: sum('spend'),
  }
  const div = (a: number, b: number, k = 1, d = 1) => (b ? Math.round((a / b) * k * 10 ** d) / 10 ** d : null)
  const canSpend = ['owner', 'ceo', 'admin', 'marketer'].includes(me.role)
  const today = new Date(Date.now() + 6 * 3.6e6).toISOString().slice(0, 10)

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Аналитика и реклама</h1>
        <PeriodPicker path="/reports" preset={preset} from={sp.from} to={sp.to} />
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-8">
        <K label="Лиды" v={n0(T.leads)} />
        <K label="Номера" v={n0(T.phones)} />
        <K label="Консультации" v={n0(T.consultations)} />
        <K label="Договоры" v={n0(T.contracts)} />
        <K label="Расходы" v={money(T.spend)} />
        <K label="CPL" v={money(div(T.spend, T.leads, 1, 2))} />
        <K label="CAC" v={money(div(T.spend, T.contracts, 1, 2))} />
        <K label="ROMI" v={pct(div(T.revenue - T.spend, T.spend, 100))} />
      </div>

      <div className="card text-sm">
        <div className="mb-1 font-semibold">Конверсии</div>
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-stone-700">
          <span>Лид → номер: <b>{pct(div(T.phones, T.leads, 100))}</b></span>
          <span>Номер → консультация: <b>{pct(div(T.consultations, T.phones, 100))}</b></span>
          <span>Консультация → договор: <b>{pct(div(T.contracts, T.consultations, 100))}</b></span>
          <span>Общая (лид → договор): <b>{pct(div(T.contracts, T.leads, 100, 2))}</b></span>
          <span>Стоимость номера: <b>{money(div(T.spend, T.phones, 1, 2))}</b></span>
          <span>Доход (оплаты): <b>{money(T.revenue)}</b></span>
        </div>
      </div>

      <section className="card overflow-x-auto p-0">
        <h2 className="p-4 pb-2 font-semibold">По соцсетям</h2>
        <table className="w-full text-sm">
          <thead className="border-y border-stone-200 bg-stone-50 text-left text-xs uppercase text-stone-500">
            <tr>{['Источник', 'Лиды', 'Номера', 'Конс.', 'Визиты', 'Договоры', 'Отказы', 'Расход', 'CPL', '$ / номер', 'CAC', 'Лид→номер', 'Общая', 'ROMI'].map((h) => <th key={h} className="p-2.5 whitespace-nowrap">{h}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const info = NETWORK_INFO[r.channel as Network]
              return (
                <tr key={r.channel} className="border-b border-stone-100">
                  <td className="p-2.5 font-medium whitespace-nowrap"><span className="mr-2 inline-block h-2.5 w-2.5 rounded-full" style={{ background: info?.color ?? '#999' }} />{info?.title ?? r.channel}</td>
                  <td className="p-2.5">{n0(r.leads)}</td><td className="p-2.5">{n0(r.phones)}</td><td className="p-2.5">{n0(r.consultations)}</td>
                  <td className="p-2.5">{n0(r.visits)}</td><td className="p-2.5 font-semibold">{n0(r.contracts)}</td><td className="p-2.5">{n0(r.refusals)}</td>
                  <td className="p-2.5">{money(r.spend)}</td><td className="p-2.5">{money(r.cpl)}</td><td className="p-2.5">{money(r.cost_per_phone)}</td>
                  <td className="p-2.5">{money(r.cac)}</td><td className="p-2.5">{pct(r.conv_lead_phone)}</td><td className="p-2.5">{pct(r.conv_total)}</td>
                  <td className={`p-2.5 font-medium ${Number(r.romi) < 0 ? 'text-red-600' : 'text-green-700'}`}>{pct(r.romi)}</td>
                </tr>
              )
            })}
            {!rows.length && <tr><td colSpan={14} className="p-6 text-center text-stone-500">За период данных нет</td></tr>}
          </tbody>
        </table>
      </section>

      <section className="card overflow-x-auto p-0">
        <h2 className="p-4 pb-2 font-semibold">По рекламным кампаниям</h2>
        <table className="w-full text-sm">
          <thead className="border-y border-stone-200 bg-stone-50 text-left text-xs uppercase text-stone-500">
            <tr>{['Кампания', 'Соцсеть', 'Лиды', 'Номера', 'Договоры', 'Доход', 'Расход', 'CPL', 'CAC', 'ROMI'].map((h) => <th key={h} className="p-2.5">{h}</th>)}</tr>
          </thead>
          <tbody>
            {(camps as any[] ?? []).map((r) => (
              <tr key={r.campaign_id} className="border-b border-stone-100">
                <td className="p-2.5 font-medium">{r.name}</td><td className="p-2.5">{NETWORK_INFO[r.channel as Network]?.title}</td>
                <td className="p-2.5">{n0(r.leads)}</td><td className="p-2.5">{n0(r.phones)}</td><td className="p-2.5">{n0(r.contracts)}</td>
                <td className="p-2.5">{money(r.revenue)}</td><td className="p-2.5">{money(r.spend)}</td><td className="p-2.5">{money(r.cpl)}</td>
                <td className="p-2.5">{money(r.cac)}</td><td className="p-2.5">{pct(r.romi)}</td>
              </tr>
            ))}
            {!camps?.length && <tr><td colSpan={10} className="p-6 text-center text-stone-500">Кампании появятся, когда придут лиды из рекламы или будут внесены расходы</td></tr>}
          </tbody>
        </table>
      </section>

      {canSpend && (
        <form action={addSpend} className="card grid gap-2 md:grid-cols-6">
          <h2 className="font-semibold md:col-span-6">Внести расход на рекламу</h2>
          <select name="campaign_id" className="input md:col-span-2" defaultValue="">
            <option value="">— новая кампания / без кампании —</option>
            {allCamps?.map((c) => <option key={c.id} value={c.id}>{c.name} ({NETWORK_INFO[c.channel_type as Network]?.title})</option>)}
          </select>
          <input name="new_campaign" placeholder="Название новой кампании" className="input" />
          <select name="channel_type" className="input" defaultValue="instagram">
            {(Object.keys(NETWORK_INFO) as Network[]).filter((x) => x !== 'wazzup').map((n) => <option key={n} value={n}>{NETWORK_INFO[n].title}</option>)}
          </select>
          <input name="spend_date" type="date" defaultValue={today} required className="input" />
          <div className="flex gap-2"><input name="amount" type="number" step="0.01" placeholder="Сумма, $" required className="input" /><button className="btn">+</button></div>
        </form>
      )}
    </div>
  )
}

function K({ label, v }: { label: string; v: string }) {
  return <div className="card p-3"><div className="text-[11px] uppercase tracking-wide text-stone-500">{label}</div><div className="mt-0.5 text-xl font-semibold">{v}</div></div>
}
