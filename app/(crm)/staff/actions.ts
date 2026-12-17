'use server'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireStaff, type Role } from '@/lib/crm/session'
import { supabaseAdmin } from '@/lib/supabase/admin'

const ADMIN_ROLES: Role[] = ['owner', 'ceo', 'admin']
const db = () => supabaseAdmin() as any

async function requireAdmin() {
  const ctx = await requireStaff()
  if (!ADMIN_ROLES.includes(ctx.me.role)) throw new Error('Недостаточно прав')
  return ctx
}
async function audit(actor: string, action: string, target: string, details: object) {
  await db().from('audit_log').insert({ actor_id: actor, action, entity: 'profile', entity_id: target, details })
}

/** Создать сотрудника (саморегистрация отключена — только администратор) */
export async function createStaff(formData: FormData) {
  const { me } = await requireAdmin()
  const role = String(formData.get('role')) as Role
  if (role === 'owner' && me.role !== 'owner') throw new Error('Роль «Собственник» может выдать только собственник')
  const password = String(formData.get('password'))
  if (password.length < 10) redirect('/staff?err=' + encodeURIComponent('Пароль — минимум 10 символов'))
  const { data, error } = await supabaseAdmin().auth.admin.createUser({
    email: String(formData.get('email')).trim().toLowerCase(),
    password,
    email_confirm: true,
    user_metadata: { full_name: String(formData.get('full_name')) },
  })
  if (error) redirect('/staff?err=' + encodeURIComponent(error.message))
  await db().from('profiles').update({ role, full_name: String(formData.get('full_name')), phone: String(formData.get('phone') ?? '') || null }).eq('id', data.user!.id)
  await audit(me.id, 'staff.create', data.user!.id, { role })
  revalidatePath('/staff')
}

export async function updateStaff(formData: FormData) {
  const { me } = await requireAdmin()
  const id = String(formData.get('id'))
  const role = String(formData.get('role')) as Role
  const { data: target } = await db().from('profiles').select('role').eq('id', id).single()
  if ((role === 'owner' || target?.role === 'owner') && me.role !== 'owner') throw new Error('Менять собственника может только собственник')
  const t = (k: string) => String(formData.get(k) ?? '')
  const span = (a: string, b: string) => (t(a) && t(b) ? [t(a), t(b)] : null)
  const weekday = span('wd_from', 'wd_to')
  const schedule = { mon: weekday, tue: weekday, wed: weekday, thu: weekday, fri: weekday, sat: span('sat_from', 'sat_to'), sun: span('sun_from', 'sun_to') }
  await db().from('profiles').update({
    role,
    in_queue: formData.get('in_queue') === 'on',
    max_active_clients: Number(t('max_active_clients')) || 60,
    work_schedule: schedule,
  }).eq('id', id)
  await audit(me.id, 'staff.update', id, { role })
  revalidatePath('/staff')
}

/** Блокировка уволенного: вход запрещён, сессии сброшены, необработанные клиенты переданы другим */
export async function setStaffActive(formData: FormData) {
  const { me } = await requireAdmin()
  const id = String(formData.get('id'))
  const active = formData.get('active') === 'true'
  if (id === me.id) throw new Error('Нельзя заблокировать себя')
  await db().from('profiles').update({ is_active: active, in_queue: active }).eq('id', id)
  await supabaseAdmin().auth.admin.updateUserById(id, { ban_duration: active ? 'none' : '876000h' })
  if (!active) {
    const { data: open } = await db().from('assignments').select('client_id').eq('manager_id', id).is('closed_at', null)
    for (const a of open ?? []) {
      await db().rpc('assign_next_manager', { p_client: a.client_id, p_method: 'transfer', p_exclude: id })
    }
  }
  await audit(me.id, active ? 'staff.unblock' : 'staff.block', id, {})
  revalidatePath('/staff')
}

export async function setPermission(formData: FormData) {
  const { me } = await requireAdmin()
  const id = String(formData.get('id'))
  const perm = String(formData.get('permission'))
  const value = String(formData.get('value'))
  if (value === 'default') await db().from('permission_overrides').delete().eq('user_id', id).eq('permission', perm)
  else await db().from('permission_overrides').upsert({ user_id: id, permission: perm, allowed: value === 'allow' })
  await audit(me.id, 'staff.permission', id, { perm, value })
  revalidatePath('/staff')
}
