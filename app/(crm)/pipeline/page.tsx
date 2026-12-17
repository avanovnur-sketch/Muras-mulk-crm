import Link from 'next/link'
import { NETWORK_INFO } from '@/lib/channels'
import type { Network } from '@/lib/channels/types'
import { fmtDate, fullName } from '@/lib/crm/format'
import { requireStaff } from '@/lib/crm/session'
import { moveStage } from '../actions'

export const dynamic = 'force-dynamic'

export default async function PipelinePage() {
  const { supabase } = await requireStaff()
  const [{ data: stages }, { data: clients }] = await Promise.all([
    supabase.from('pipeline_stages').select('id, name_ru, is_extra').eq('is_active', true).order('sort_order'),
    supabase.from('clients')
      .select('id, public_no, first_name, last_name, phone_e164, first_channel, stage_id, next_contact_at, profiles!clients_manager_id_fkey(full_name)')
      .is('deleted_at', null).order('updated_at', { ascending: false }).limit(1000),
  ])

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Воронка продаж</h1>
      <div className="flex gap-3 overflow-x-auto pb-4">
        {stages?.map((s) => {
          const list = (clients ?? []).filter((c) => c.stage_id === s.id)
          return (
            <div key={s.id} className={`w-64 shrink-0 rounded-xl p-2 ${s.is_extra ? 'bg-stone-200/60' : 'bg-brand-soft'}`}>
              <div className="flex items-center justify-between px-1 pb-2 text-sm font-semibold">
                <span>{s.name_ru}</span><span className="text-stone-500">{list.length}</span>
              </div>
              <div className="space-y-2">
                {list.slice(0, 100).map((c: any) => {
                  const n = NETWORK_INFO[c.first_channel as Network]
                  return (
                    <div key={c.id} className="rounded-lg bg-white p-2 text-sm shadow-sm">
                      <Link href={`/clients/${c.id}`} className="font-medium hover:underline">{fullName(c)}</Link>
                      <div className="text-xs text-stone-500">{c.phone_e164 ?? 'без номера'}</div>
                      <div className="mt-1 flex items-center justify-between text-xs">
                        {n && <span className="badge text-white" style={{ background: n.color }}>{n.title}</span>}
                        <span className="text-stone-500">{c.profiles?.full_name?.split(' ')[0] ?? '—'}</span>
                      </div>
                      {c.next_contact_at && <div className="mt-1 text-xs text-amber-700">⏰ {fmtDate(c.next_contact_at)}</div>}
                      <form action={moveStage} className="mt-2 flex gap-1">
                        <input type="hidden" name="id" value={c.id} />
                        <select name="stage_id" defaultValue={s.id} className="input py-1 text-xs">
                          {stages.map((x) => <option key={x.id} value={x.id}>{x.name_ru}</option>)}
                        </select>
                        <button className="btn-ghost px-2 py-1 text-xs">→</button>
                      </form>
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
