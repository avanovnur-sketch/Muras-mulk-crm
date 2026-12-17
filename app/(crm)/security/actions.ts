'use server'
import { revalidatePath } from 'next/cache'
import { requireStaff } from '@/lib/crm/session'

export type EnrollState = { factorId?: string; qr?: string; secret?: string; error?: string; done?: boolean }

export async function startEnroll(): Promise<EnrollState> {
  const { supabase } = await requireStaff()
  // удаляем незавершённые попытки
  const { data: list } = await supabase.auth.mfa.listFactors()
  for (const f of list?.all ?? []) if (f.status === 'unverified') await supabase.auth.mfa.unenroll({ factorId: f.id })
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `CRM ${Date.now()}` })
  if (error) return { error: error.message }
  return { factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret }
}

export async function confirmEnroll(_: EnrollState, formData: FormData): Promise<EnrollState> {
  const { supabase } = await requireStaff()
  const factorId = String(formData.get('factorId'))
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: String(formData.get('code')).replace(/\s/g, '') })
  if (error) return { factorId, qr: String(formData.get('qr')), secret: String(formData.get('secret')), error: 'Неверный код, попробуйте ещё раз' }
  revalidatePath('/security')
  return { done: true }
}
