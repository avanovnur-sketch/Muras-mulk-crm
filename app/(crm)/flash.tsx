'use client'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'

/** Сообщение об ошибке действия (?err=...) — на любой странице CRM */
export function Flash() {
  const sp = useSearchParams()
  const router = useRouter()
  const path = usePathname()
  const err = sp.get('err')
  if (!err) return null
  const close = () => { const q = new URLSearchParams(sp); q.delete('err'); router.replace(q.size ? `${path}?${q}` : path) }
  return (
    <div className="mb-4 flex items-start justify-between gap-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">
      <span>⚠️ {err}</span>
      <button onClick={close} className="text-red-500 hover:text-red-800" aria-label="Закрыть">✕</button>
    </div>
  )
}
