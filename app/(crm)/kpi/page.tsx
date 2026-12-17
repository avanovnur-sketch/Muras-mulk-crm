import { redirect } from 'next/navigation'
import { money, n0, pct, resolvePeriod } from '@/lib/crm/period'
import { requireStaff, SEES_ALL } from '@/lib/crm/session'
import { savePlan } from '../actions'
import { PeriodPicker } from '../period-picker'

export const dynamic = 'force-dynamic'

export default async function KpiPage({ searchParams }: { searchParams: Promise<{ p?: string; from?: string; to?: string }> }) {
  const sp = await searchParams
  const { supabase, me } = await requireStaff()
  if (!SEES_ALL.includes(me.role)) redirect('/me')
  const { from, to, preset } = resolvePeriod(sp)
  const { data } = await supabase.rpc('report_managers', { p_from: from.toISOString(), p_to: to.toISOString() })
  const rows = (data ?? []) as any[]
  const canPlan = ['owner', 'ceo', 'deputy', 'sales_head'].includes(me.role)
  const month = new Date(Date.now() + 6 * 3.6e6).toISOString().slice(0, 7)

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">KPI менеджеров</h1>
        <PeriodPicker path="/kpi" preset={preset} from={sp.from} to={sp.to} />
      </div>
      <p className="text-sm text-stone-500">План и бонусы берутся за месяц, в котором начинается выбранный период.</p>

      <section className="card overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="border-b border-stone-200 bg-stone-50 text-left text-xs uppercase text-stone-500">
            <tr>{['Менеджер', 'Получено', 'Связались', 'Ответ, мин', 'Конс.', 'Приглаш.', 'Визиты', 'Договоры', 'Отказы', 'Конверсия', 'План', 'Выполнение', 'Бонус'].map((h) => <th key={h} className="p-2.5 whitespace-nowrap">{h}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.manager_id} className="border-b border-stone-100">
                <td className="p-2.5 font-medium">{r.full_name}</td>
                <td className="p-2.5">{n0(r.received)}</td><td className="p-2.5">{n0(r.contacted)}</td>
                <td className={`p-2.5 ${Number(r.avg_response_min) > 5 ? 'text-red-600' : ''}`}>{r.avg_response_min ?? '—'}</td>
                <td className="p-2.5">{n0(r.consultations)}</td><td className="p-2.5">{n0(r.invited)}</td><td className="p-2.5">{n0(r.visits)}</td>
                <td className="p-2.5 font-semibold">{n0(r.contracts)}</td><td className="p-2.5">{n0(r.refusals)}</td>
                <td className="p-2.5">{pct(r.conversion)}</td><td className="p-2.5">{r.plan_contracts ?? '—'}</td>
                <td className="p-2.5">
                  {r.plan_pct != null ? (
                    <div className="flex items-center gap-2"><div className="h-2 w-20 rounded bg-stone-100"><div className="h-2 rounded bg-brand" style={{ width: `${Math.min(100, r.plan_pct)}%` }} /></div>{r.plan_pct}%</div>
                  ) : '—'}
                </td>
                <td className="p-2.5">{money(r.bonus)}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={13} className="p-6 text-center text-stone-500">Нет менеджеров. Добавьте сотрудников на странице «Сотрудники».</td></tr>}
          </tbody>
        </table>
      </section>

      {canPlan && rows.length > 0 && (
        <form action={savePlan} className="card grid gap-2 md:grid-cols-4 lg:grid-cols-8">
          <h2 className="font-semibold md:col-span-4 lg:col-span-8">План и бонусы на месяц</h2>
          <select name="manager_id" required className="input lg:col-span-2">{rows.map((r) => <option key={r.manager_id} value={r.manager_id}>{r.full_name}</option>)}</select>
          <input name="month" type="month" defaultValue={month} required className="input" />
          <input name="target_leads" type="number" placeholder="Лидов" className="input" />
          <input name="target_consultations" type="number" placeholder="Консультаций" className="input" />
          <input name="target_contracts" type="number" placeholder="Договоров" required className="input" />
          <input name="per_contract" type="number" placeholder="$ за договор" className="input" />
          <div className="flex gap-2"><input name="plan_bonus" type="number" placeholder="$ за план" className="input" /><button className="btn">OK</button></div>
        </form>
      )}
    </div>
  )
}
