import 'server-only'
import { redirect } from 'next/navigation'
import { cache } from 'react'
import { supabaseServer } from '../supabase/server'

export type Role = 'owner' | 'ceo' | 'deputy' | 'sales_head' | 'admin' | 'manager' | 'call_center' | 'online_manager' | 'marketer' | 'auditor'

export const ROLE_TITLES: Record<Role, string> = {
  owner: 'Собственник', ceo: 'Генеральный директор', deputy: 'Заместитель', sales_head: 'Руководитель продаж',
  admin: 'Администратор', manager: 'Менеджер по клиентам', call_center: 'Колл-центр',
  online_manager: 'Онлайн-менеджер', marketer: 'Маркетолог', auditor: 'Внутренний контроль',
}
export const SEES_ALL: Role[] = ['owner', 'ceo', 'deputy', 'sales_head', 'admin', 'auditor', 'marketer']
export const SETTINGS_ROLES: Role[] = ['owner', 'ceo', 'admin']

/** Один раз за запрос: layout и страница используют один и тот же результат */
export const requireStaff = cache(async function requireStaff() {
  const supabase = await supabaseServer()
  const { data: claims } = await supabase.auth.getClaims()
  const uid = claims?.claims?.sub
  if (!uid) redirect('/login')
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
  if (aal && aal.nextLevel === 'aal2' && aal.currentLevel !== 'aal2') redirect('/login/mfa')
  const { data: me } = await supabase.from('profiles').select('id, full_name, role, is_active').eq('id', uid).single()
  if (!me || !me.is_active) {
    await supabase.auth.signOut()
    redirect('/login?error=1')
  }
  return { supabase, me: me as { id: string; full_name: string; role: Role } }
})
