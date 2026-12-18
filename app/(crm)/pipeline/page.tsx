import { NETWORK_INFO } from '@/lib/channels'
import type { Network } from '@/lib/channels/types'
import { fmtDate, fullName } from '@/lib/crm/format'
import { requireStaff } from '@/lib/crm/session'
import { Board } from './board'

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
      <div>
        <h1 className="text-2xl font-semibold">Воронка продаж</h1>
        <p className="text-sm text-stone-500">Перетащите карточку мышкой на нужный этап — история изменений сохраняется автоматически.</p>
      </div>
      <Board
        stages={(stages ?? []).map((s) => ({ id: s.id, name: s.name_ru, extra: s.is_extra }))}
        cards={(clients ?? []).map((c: any) => ({
          id: c.id, name: fullName(c), phone: c.phone_e164, stageId: c.stage_id,
          net: NETWORK_INFO[c.first_channel as Network],
          manager: c.profiles?.full_name?.split(' ')[0],
          next: c.next_contact_at ? fmtDate(c.next_contact_at) : null,
        }))}
      />
    </div>
  )
}
