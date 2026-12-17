import { redirect } from 'next/navigation'
import { supabaseServer } from '@/lib/supabase/server'

async function verify(formData: FormData) {
  'use server'
  const supabase = await supabaseServer()
  const { data } = await supabase.auth.mfa.listFactors()
  const factor = data?.totp?.find((f) => f.status === 'verified')
  if (!factor) redirect('/')
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code: String(formData.get('code')).replace(/\s/g, '') })
  if (error) redirect('/login/mfa?error=1')
  redirect('/')
}

async function cancel() {
  'use server'
  const supabase = await supabaseServer()
  await supabase.auth.signOut()
  redirect('/login')
}

export default async function MfaPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="card w-full max-w-sm space-y-4">
        <h1 className="text-xl font-semibold">Код подтверждения</h1>
        <p className="text-sm text-stone-600">Введите 6-значный код из приложения-аутентификатора.</p>
        {error && <p className="rounded-lg bg-red-50 p-2 text-sm text-red-700">Неверный код</p>}
        <form action={verify} className="space-y-3">
          <input name="code" inputMode="numeric" autoComplete="one-time-code" autoFocus required maxLength={7} className="input text-center text-lg tracking-[0.4em]" />
          <button className="btn w-full justify-center">Войти</button>
        </form>
        <form action={cancel}><button className="text-sm text-stone-500 underline">Выйти</button></form>
      </div>
    </main>
  )
}
