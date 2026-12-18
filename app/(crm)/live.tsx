'use client'
import { useRouter } from 'next/navigation'
import { useEffect, useRef } from 'react'
import { supabaseBrowser } from '@/lib/supabase/browser'

/**
 * Живые обновления без перезагрузки: новые сообщения, уведомления, изменения карточек.
 * Права доступа соблюдаются — сотрудник получает события только по тем данным, которые ему видны.
 */
export function Live({ table, filter }: { table: 'messages' | 'notifications' | 'clients'; filter?: string }) {
  const router = useRouter()
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    const sb = supabaseBrowser()
    const ch = sb
      .channel(`live-${table}-${filter ?? 'all'}`)
      .on('postgres_changes', { event: '*', schema: 'public', table, ...(filter ? { filter } : {}) }, () => {
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(() => router.refresh(), 400)
      })
      .subscribe()
    return () => { sb.removeChannel(ch) }
  }, [table, filter, router])
  return null
}
