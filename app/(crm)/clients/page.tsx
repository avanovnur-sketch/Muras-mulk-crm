import Link from 'next/link'
import { NETWORK_INFO } from '@/lib/channels'
import type { Network } from '@/lib/channels/types'
import { fmtDate, fullName } from '@/lib/crm/format'
import { Live } from '../live'
import { requireStaff } from '@/lib/crm/session'
import { Assign } from './assign'

const CAN_TRANSFER = ['owner', 'ceo', 'deputy', 'sales_head', 'admin']
const ASSIGNABLE = ['manager', 'online_manager', 'call_center', 'sales_head']

export const dynamic = 'force-dynamic'

type SP = { q?: string; net?: string; stage?: string; mgr?: string; sort?: string; page?: string }
const PAGE = 50

export default async function ClientsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams
  const { supabase, me } = await requireStaff()
  const canTransfer = CAN_TRANSFER.includes(me.role)
  const page = Math.max(1, Number(sp.page ?? 1))

  let q = supabase.from('clients')
    .select('id, manager_id, public_no, first_name, last_name, phone_e164, first_channel, city, created_at, next_contact_at, last_inbound_at, pipeline_stages(name_ru), profiles!clients_manager_id_fkey(full_name)', { count: 'exact' })
    .is('deleted_at', null)
  if (sp.q) {
    const s = sp.q.replace(/[%,()]/g, '')
    const digits = s.replace(/\D/g, '')
    q = q.or([`first_name.ilike.%${s}%`, `last_name.ilike.%${s}%`, `city.ilike.%${s}%`, digits ? `phone_e164.ilike.%${digits}%` : '', /^\d+$/.test(s) ? `public_no.eq.${s}` : ''].filter(Boolean).join(','))
  }
  if (sp.net) q = q.eq('first_channel', sp.net)
  if (sp.stage) q = q.eq('stage_id', Number(sp.stage))
  if (sp.mgr === 'none') q = q.is('manager_id', null)
  else if (sp.mgr) q = q.eq('manager_id', sp.mgr)
  const sort = sp.sort ?? 'last_inbound_at'
  q = q.order(sort, { ascending: sort === 'next_contact_at', nullsFirst: false }).range((page - 1) * PAGE, page * PAGE - 1)

  const [{ data: clients, count }, { data: stages }, { data: managers }] = await Promise.all([
    q,
    supabase.from('pipeline_stages').select('id, name_ru').eq('is_active', true).order('sort_order'),
    supabase.from('profiles').select('id, full_name, role').eq('is_active', true).order('full_name'),
  ])

  const assignable = (managers ?? []).filter((m: any) => ASSIGNABLE.includes(m.role))

  return (
    <div className="space-y-4">
      <Live table="clients" />
      <div className="flex items-end justify-between">
        <h1 className="text-2xl font-semibold">Клиенты <span className="text-stone-400">{count ?? 0}</span></h1>
        <a className="btn-ghost" href={`/api/export/clients?${new URLSearchParams(Object.entries({ net: sp.net, stage: sp.stage, mgr: sp.mgr }).filter(([, v]) => v) as [string, string][])}`}>Выгрузить в Excel</a>
      </div>

      <form className="card grid gap-2 md:grid-cols-6">
        <input name="q" defaultValue={sp.q} placeholder="Имя, телефон, город, №" className="input md:col-span-2" />
        <select name="net" defaultValue={sp.net ?? ''} className="input">
          <option value="">Все соцсети</option>
          {(Object.keys(NETWORK_INFO) as Network[]).filter((x) => x !== 'wazzup').map((n) => <option key={n} value={n}>{NETWORK_INFO[n].title}</option>)}
        </select>
        <select name="stage" defaultValue={sp.stage ?? ''} className="input">
          <option value="">Все этапы</option>
          {stages?.map((s) => <option key={s.id} value={s.id}>{s.name_ru}</option>)}
        </select>
        <select name="mgr" defaultValue={sp.mgr ?? ''} className="input">
          <option value="">Все менеджеры</option>
          <option value="none">Без менеджера</option>
          {managers?.map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}
        </select>
        <div className="flex gap-2">
          <select name="sort" defaultValue={sort} className="input">
            <option value="last_inbound_at">Последнее сообщение</option>
            <option value="created_at">Дата обращения</option>
            <option value="next_contact_at">Следующий контакт</option>
          </select>
          <button className="btn">Найти</button>
        </div>
      </form>

      <div className="card overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="border-b border-stone-200 bg-stone-50 text-left text-xs uppercase text-stone-500">
            <tr>
              <th className="p-3">№</th><th className="p-3">Клиент</th><th className="p-3">Телефон</th>
              <th className="p-3">Источник</th><th className="p-3">Этап</th><th className="p-3">Менеджер</th>
              <th className="p-3">Обращение</th><th className="p-3">След. контакт</th>
            </tr>
          </thead>
          <tbody>
            {clients?.map((c: any) => {
              const net = NETWORK_INFO[c.first_channel as Network]
              return (
                <tr key={c.id} className="border-b border-stone-100 hover:bg-brand-soft/50">
                  <td className="p-3 text-stone-400">{c.public_no}</td>
                  <td className="p-3"><Link href={`/clients/${c.id}`} className="font-medium hover:underline">{fullName(c)}</Link><div className="text-xs text-stone-500">{c.city}</div></td>
                  <td className="p-3 whitespace-nowrap">{c.phone_e164 ?? <span className="text-stone-400">нет</span>}</td>
                  <td className="p-3">{net && <span className="badge text-white" style={{ background: net.color }}>{net.title}</span>}</td>
                  <td className="p-3">{c.pipeline_stages?.name_ru}</td>
                  <td className="p-3">{canTransfer
                    ? <Assign clientId={c.id} current={c.manager_id} managers={assignable} />
                    : (c.profiles?.full_name ?? <span className="text-red-600">не назначен</span>)}</td>
                  <td className="p-3 whitespace-nowrap text-stone-500">{fmtDate(c.created_at)}</td>
                  <td className="p-3 whitespace-nowrap">{fmtDate(c.next_contact_at)}</td>
                </tr>
              )
            })}
            {!clients?.length && <tr><td colSpan={8} className="p-6 text-center text-stone-500">Ничего не найдено</td></tr>}
          </tbody>
        </table>
      </div>
      {(count ?? 0) > PAGE && (
        <div className="flex gap-2">
          {page > 1 && <Link className="btn-ghost" href={`?${new URLSearchParams({ ...sp, page: String(page - 1) } as any)}`}>← Назад</Link>}
          {page * PAGE < (count ?? 0) && <Link className="btn-ghost" href={`?${new URLSearchParams({ ...sp, page: String(page + 1) } as any)}`}>Далее →</Link>}
        </div>
      )}
    </div>
  )
}
