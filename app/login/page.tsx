import { redirect } from 'next/navigation'
import { supabaseServer } from '@/lib/supabase/server'

async function signIn(formData: FormData) {
  'use server'
  const supabase = await supabaseServer()
  const { error } = await supabase.auth.signInWithPassword({
    email: String(formData.get('email')),
    password: String(formData.get('password')),
  })
  if (error) redirect('/login?error=1')
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
  redirect(aal?.nextLevel === 'aal2' && aal.currentLevel !== 'aal2' ? '/login/mfa' : '/')
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <form action={signIn} className="card w-full max-w-sm space-y-4">
        <div>
          <div className="text-xs font-semibold tracking-widest text-gold">МУРАС МҮЛК</div>
          <h1 className="text-xl font-semibold">Вход в CRM</h1>
        </div>
        {error && <p className="rounded-lg bg-red-50 p-2 text-sm text-red-700">Неверный email или пароль</p>}
        <div><label className="label">Email</label><input name="email" type="email" required className="input" autoComplete="username" /></div>
        <div><label className="label">Пароль</label><input name="password" type="password" required className="input" autoComplete="current-password" /></div>
        <button className="btn w-full justify-center">Войти</button>
      </form>
    </main>
  )
}
