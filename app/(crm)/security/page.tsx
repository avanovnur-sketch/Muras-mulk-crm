import { requireStaff } from '@/lib/crm/session'
import { Enroll } from './enroll'

export const dynamic = 'force-dynamic'

export default async function SecurityPage() {
  const { supabase } = await requireStaff()
  const { data } = await supabase.auth.mfa.listFactors()
  const active = (data?.totp ?? []).filter((f) => f.status === 'verified')
  return (
    <div className="max-w-xl space-y-4">
      <h1 className="text-2xl font-semibold">Безопасность</h1>
      <section className="card space-y-3">
        <h2 className="font-semibold">Двухфакторный вход</h2>
        <p className="text-sm text-stone-600">После включения при входе нужен пароль и код из приложения на телефоне. Даже если пароль украдут, без телефона в CRM не войти.</p>
        {active.length ? <p className="rounded-lg bg-green-50 p-3 text-sm text-green-800">Включён ✅ (с {new Date(active[0].created_at).toLocaleDateString('ru-RU')})</p> : <Enroll />}
      </section>
    </div>
  )
}
