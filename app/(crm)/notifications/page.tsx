import Link from 'next/link'
import { fmtDate } from '@/lib/crm/format'
import { requireStaff } from '@/lib/crm/session'
import { markAllRead } from '../actions'

export const dynamic = 'force-dynamic'

const ICON: Record<string, string> = {
  new_lead: '🆕', phone_captured: '📱', no_response: '⏰', escalation: '🚨', status: '🔁',
  contract: '📝', payment: '💵', plan_lag: '📉', tech_error: '⚠️',
}

export default async function NotificationsPage() {
  const { supabase, me } = await requireStaff()
  const { data } = await supabase.from('notifications').select('id, kind, title, body, client_id, read_at, created_at')
    .eq('user_id', me.id).order('created_at', { ascending: false }).limit(200)
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Уведомления</h1>
        <form action={markAllRead}><button className="btn-ghost">Отметить все прочитанными</button></form>
      </div>
      <ul className="card divide-y divide-stone-100 p-0">
        {data?.map((n) => (
          <li key={n.id} className={`flex gap-3 p-3 text-sm ${n.read_at ? 'text-stone-500' : ''}`}>
            <span>{ICON[n.kind] ?? '•'}</span>
            <div className="flex-1">
              {n.client_id ? <Link href={`/clients/${n.client_id}`} className="font-medium hover:underline">{n.title}</Link> : <span className="font-medium">{n.title}</span>}
              {n.body && <span> — {n.body}</span>}
            </div>
            <span className="whitespace-nowrap text-xs text-stone-400">{fmtDate(n.created_at)}</span>
          </li>
        ))}
        {!data?.length && <li className="p-6 text-center text-stone-500">Уведомлений нет</li>}
      </ul>
    </div>
  )
}
