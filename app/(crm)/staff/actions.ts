'use server'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { callEdge } from '@/lib/crm/edge'
import { requireStaff, type Role } from '@/lib/crm/session'

const ADMIN_ROLES: Role[] = ['owner', 'ceo', 'admin']

async function requireAdmin() {
  const ctx = await requireStaff()
  if (!ADMIN_ROLES.includes(ctx.me.role)) redirect('/staff?err=' + encodeURIComponent('Недостаточно прав'))
  return ctx
}
async function audit(supabase: any, actor: string, action: string, target: string, details: object) {
  await supabase.from('audit_log').insert({ actor_id: actor, action, entity: 'profile', entity_id: target, details })
}

/** Создать сотрудника (саморегистрация отключена — только администратор) */
export async function createStaff(formData: FormData) {
  await requireAdmin()
  const r = await callEdge('create_staff', {
    email: String(formData.get('email')), password: String(formData.get('password')),
    full_name: String(formData.get('full_name')), phone: String(formData.get('phone') ?? ''), role: String(formData.get('role')),
  })
  revalidatePath('/staff')
  if (r.error) redirect('/staff?err=' + encodeURIComponent(r.error))
}

export async function updateStaff(formData: FormData) {
  const { supabase, me } = await requireAdmin()
  const id = String(formData.get('id'))
  const role = String(formData.get('role')) as Role
  const { data: target } = await supabase.from('profiles').select('role').eq('id', id).single()
  if ((role === 'owner' || target?.role === 'owner') && me.role !== 'owner') redirect('/staff?err=' + encodeURIComponent('Менять собственника может только собственник'))
  const t = (k: string) => String(formData.get(k) ?? '')
  const span = (a: string, b: string) => (t(a) && t(b) ? [t(a), t(b)] : null)
  const weekday = span('wd_from', 'wd_to')
  const schedule = { mon: weekday, tue: weekday, wed: weekday, thu: weekday, fri: weekday, sat: span('sat_from', 'sat_to'), sun: span('sun_from', 'sun_to') }
  const { error } = await supabase.from('profiles').update({
    role,
    in_queue: formData.get('in_queue') === 'on',
    max_active_clients: Number(t('max_active_clients')) || 60,
    work_schedule: schedule,
  }).eq('id', id)
  if (error) redirect('/staff?err=' + encodeURIComponent(error.message))
  await audit(supabase, me.id, 'staff.update', id, { role })
  revalidatePath('/staff')
}

/** Блокировка уволенного: вход запрещён, необработанные клиенты переданы другим (делает серверная функция) */
export async function setStaffActive(formData: FormData) {
  await requireAdmin()
  const r = await callEdge('set_staff_active', { id: String(formData.get('id')), active: formData.get('active') === 'true' })
  revalidatePath('/staff')
  if (r.error) redirect('/staff?err=' + encodeURIComponent(r.error))
}

export async function setPermission(formData: FormData) {
  const { supabase, me } = await requireAdmin()
  const id = String(formData.get('id'))
  const perm = String(formData.get('permission'))
  const value = String(formData.get('value'))
  if (value === 'default') await supabase.from('permission_overrides').delete().eq('user_id', id).eq('permission', perm)
  else await supabase.from('permission_overrides').upsert({ user_id: id, permission: perm, allowed: value === 'allow' })
  await audit(supabase, me.id, 'staff.permission', id, { perm, value })
  revalidatePath('/staff')
}
