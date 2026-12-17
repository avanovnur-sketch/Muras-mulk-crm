import 'server-only'
import { supabaseServer } from '../supabase/server'

/**
 * Вызов серверной функции Supabase «crm» от имени вошедшего сотрудника.
 * Права проверяет сама функция; секретный ключ сайту не нужен.
 */
export async function callEdge<T = any>(action: string, body: Record<string, unknown> = {}): Promise<T & { error?: string; ok?: boolean }> {
  const supabase = await supabaseServer()
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return { error: 'Требуется вход' } as any
  const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/crm/admin`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
      apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    },
    body: JSON.stringify({ action, ...body }),
    cache: 'no-store',
  })
  return res.json().catch(() => ({ error: `Ошибка сервера (${res.status})` }))
}

export const FUNCTIONS_URL = () => `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/crm`
