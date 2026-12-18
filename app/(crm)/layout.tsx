import Link from 'next/link'
import { ROLE_TITLES, requireStaff, SEES_ALL, SETTINGS_ROLES } from '@/lib/crm/session'
import { signOut } from './actions'
import { Suspense } from 'react'
import { Flash } from './flash'
import { Live } from './live'

export default async function CrmLayout({ children }: { children: React.ReactNode }) {
  const { supabase, me } = await requireStaff()
  const { count: unread } = await supabase.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null)

  const lead = SEES_ALL.includes(me.role)
  const nav = [
    ...(lead ? [{ href: '/', label: 'Панель' }] : []),
    { href: '/me', label: 'Мой кабинет' },
    { href: '/clients', label: 'Клиенты' },
    { href: '/pipeline', label: 'Воронка' },
    { href: '/notifications', label: unread ? `Уведомления (${unread})` : 'Уведомления' },
    ...(lead ? [{ href: '/reports', label: 'Аналитика' }, { href: '/kpi', label: 'KPI' }] : []),
    ...(SETTINGS_ROLES.includes(me.role) ? [{ href: '/staff', label: 'Сотрудники' }, { href: '/channels', label: 'Соцсети' }, { href: '/bot', label: 'Чат-бот' }] : []),
    { href: '/security', label: 'Безопасность' },
  ]
  return (
    <div className="min-h-screen md:flex">
      <aside className="border-b border-stone-200 bg-white md:sticky md:top-0 md:h-screen md:w-56 md:border-b-0 md:border-r">
        <div className="p-4">
          <div className="text-[11px] font-semibold tracking-[0.2em] text-gold">МУРАС МҮЛК</div>
          <div className="text-sm font-semibold">Lead CRM</div>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-2 pb-2 md:flex-col">
          {nav.map((n) => (
            <Link key={n.href} href={n.href} className="whitespace-nowrap rounded-lg px-3 py-2 text-sm hover:bg-brand-soft">{n.label}</Link>
          ))}
        </nav>
        <div className="hidden p-4 text-xs text-stone-500 md:absolute md:bottom-0 md:block">
          <div className="font-medium text-stone-800">{me.full_name}</div>
          <div>{ROLE_TITLES[me.role]}</div>
          {!!unread && <div className="mt-2 badge bg-red-100 text-red-700">{unread} уведомл.</div>}
          <form action={signOut}><button className="mt-2 underline">Выйти</button></form>
        </div>
      </aside>
      <main className="min-w-0 flex-1 p-4 md:p-6"><Suspense><Flash /></Suspense>{children}</main>
      <Live table="notifications" filter={`user_id=eq.${me.id}`} />
    </div>
  )
}
