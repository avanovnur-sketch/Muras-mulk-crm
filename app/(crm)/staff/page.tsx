import { redirect } from 'next/navigation'
import { ROLE_TITLES, requireStaff, type Role } from '@/lib/crm/session'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { createStaff, setPermission, setStaffActive, updateStaff } from './actions'

export const dynamic = 'force-dynamic'

export default async function StaffPage({ searchParams }: { searchParams: Promise<{ err?: string }> }) {
  const { err } = await searchParams
  const { supabase, me } = await requireStaff()
  if (!['owner', 'ceo', 'admin'].includes(me.role)) redirect('/')
  const [{ data: staff }, users, { data: perms }] = await Promise.all([
    supabase.from('profiles').select('*').order('is_active', { ascending: false }).order('full_name'),
    supabaseAdmin().auth.admin.listUsers({ perPage: 1000 }),
    supabase.from('permission_overrides').select('user_id, permission, allowed'),
  ])
  const emails = new Map(users.data.users.map((u) => [u.id, { email: u.email, mfa: (u.factors ?? []).some((f) => f.status === 'verified'), last: u.last_sign_in_at }]))
  const roles = (Object.keys(ROLE_TITLES) as Role[]).filter((r) => r !== 'owner' || me.role === 'owner')
  const exportPerm = (id: string) => perms?.find((p) => p.user_id === id && p.permission === 'export.excel')

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Сотрудники и права</h1>
      {err && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{err}</div>}

      <form action={createStaff} className="card grid gap-2 md:grid-cols-6">
        <h2 className="font-semibold md:col-span-6">Добавить сотрудника</h2>
        <input name="full_name" required placeholder="Имя и фамилия" className="input" />
        <input name="email" type="email" required placeholder="Email для входа" className="input" />
        <input name="phone" placeholder="Телефон" className="input" />
        <input name="password" type="password" required minLength={10} placeholder="Временный пароль (10+)" className="input" autoComplete="new-password" />
        <select name="role" className="input" defaultValue="manager">{roles.map((r) => <option key={r} value={r}>{ROLE_TITLES[r]}</option>)}</select>
        <button className="btn justify-center">Создать</button>
      </form>

      <div className="space-y-3">
        {staff?.map((s: any) => {
          const info = emails.get(s.id)
          const ws = s.work_schedule ?? {}
          const ep = exportPerm(s.id)
          return (
            <div key={s.id} className={`card space-y-2 ${s.is_active ? '' : 'opacity-60'}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold">{s.full_name} {!s.is_active && <span className="badge bg-red-100 text-red-700">заблокирован</span>}</div>
                  <div className="text-xs text-stone-500">{info?.email} · {ROLE_TITLES[s.role as Role]} · 2FA: {info?.mfa ? '✅' : '—'} · вход: {info?.last ? new Date(info.last).toLocaleString('ru-RU') : 'не входил'}</div>
                </div>
                {s.id !== me.id && (
                  <form action={setStaffActive}>
                    <input type="hidden" name="id" value={s.id} /><input type="hidden" name="active" value={String(!s.is_active)} />
                    <button className={s.is_active ? 'btn-ghost text-red-700' : 'btn-ghost'}>{s.is_active ? 'Заблокировать (уволен)' : 'Разблокировать'}</button>
                  </form>
                )}
              </div>
              <form action={updateStaff} className="grid items-end gap-2 text-sm md:grid-cols-8">
                <input type="hidden" name="id" value={s.id} />
                <label className="md:col-span-2"><span className="label">Роль</span><select name="role" defaultValue={s.role} className="input" disabled={s.role === 'owner' && me.role !== 'owner'}>{(s.role === 'owner' ? (Object.keys(ROLE_TITLES) as Role[]) : roles).map((r) => <option key={r} value={r}>{ROLE_TITLES[r]}</option>)}</select></label>
                <label><span className="label">Пн–Пт</span><div className="flex gap-1"><input name="wd_from" type="time" defaultValue={ws.mon?.[0] ?? ''} className="input px-1" /><input name="wd_to" type="time" defaultValue={ws.mon?.[1] ?? ''} className="input px-1" /></div></label>
                <label><span className="label">Сб</span><div className="flex gap-1"><input name="sat_from" type="time" defaultValue={ws.sat?.[0] ?? ''} className="input px-1" /><input name="sat_to" type="time" defaultValue={ws.sat?.[1] ?? ''} className="input px-1" /></div></label>
                <label><span className="label">Вс</span><div className="flex gap-1"><input name="sun_from" type="time" defaultValue={ws.sun?.[0] ?? ''} className="input px-1" /><input name="sun_to" type="time" defaultValue={ws.sun?.[1] ?? ''} className="input px-1" /></div></label>
                <label><span className="label">Макс. клиентов</span><input name="max_active_clients" type="number" defaultValue={s.max_active_clients} className="input" /></label>
                <label className="flex items-center gap-2 pb-2"><input name="in_queue" type="checkbox" defaultChecked={s.in_queue} /> в очереди заявок</label>
                <button className="btn-ghost justify-center">Сохранить</button>
              </form>
              <form action={setPermission} className="flex items-center gap-2 text-xs text-stone-600">
                <input type="hidden" name="id" value={s.id} /><input type="hidden" name="permission" value="export.excel" />
                Выгрузка в Excel:
                <select name="value" defaultValue={ep ? (ep.allowed ? 'allow' : 'deny') : 'default'} className="input w-40 py-1 text-xs">
                  <option value="default">по роли</option><option value="allow">разрешить</option><option value="deny">запретить</option>
                </select>
                <button className="btn-ghost px-2 py-1 text-xs">OK</button>
              </form>
            </div>
          )
        })}
      </div>
    </div>
  )
}
