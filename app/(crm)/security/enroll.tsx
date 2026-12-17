'use client'
import { useActionState, useState } from 'react'
import { confirmEnroll, startEnroll, type EnrollState } from './actions'

export function Enroll() {
  const [init, setInit] = useState<EnrollState | null>(null)
  const [state, verify, pending] = useActionState(confirmEnroll, {} as EnrollState)
  const cur = state.qr ? state : init
  if (state.done) return <p className="rounded-lg bg-green-50 p-3 text-sm text-green-800">Двухфакторный вход включён ✅</p>
  if (!cur?.qr) {
    return (
      <div className="space-y-2">
        {init?.error && <p className="text-sm text-red-700">{init.error}</p>}
        <button className="btn" onClick={async () => setInit(await startEnroll())}>Включить двухфакторный вход</button>
      </div>
    )
  }
  return (
    <form action={verify} className="space-y-3">
      <p className="text-sm">1. Откройте Google Authenticator или Microsoft Authenticator и отсканируйте код:</p>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={cur.qr} alt="QR-код" className="h-48 w-48 rounded-lg border border-stone-200 bg-white p-2" />
      <p className="text-xs text-stone-500">Или введите ключ вручную: <code className="break-all">{cur.secret}</code></p>
      <input type="hidden" name="factorId" value={cur.factorId} />
      <input type="hidden" name="qr" value={cur.qr} />
      <input type="hidden" name="secret" value={cur.secret} />
      <p className="text-sm">2. Введите 6-значный код из приложения:</p>
      <div className="flex gap-2">
        <input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required className="input w-36 text-center tracking-widest" />
        <button className="btn" disabled={pending}>Подтвердить</button>
      </div>
      {state.error && <p className="text-sm text-red-700">{state.error}</p>}
    </form>
  )
}
