import 'server-only'
import { createClient } from '@supabase/supabase-js'

/** Серверный клиент с полными правами. Только для вебхуков, бота и фоновых задач. */
let cached: ReturnType<typeof createClient> | null = null
export function supabaseAdmin() {
  if (!cached) {
    cached = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
  }
  return cached
}
