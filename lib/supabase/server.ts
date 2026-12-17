import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'

/** Клиент от имени вошедшего сотрудника — работают права доступа (RLS). */
export async function supabaseServer() {
  const store = await cookies()
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll: () => store.getAll(),
        setAll: (list) => {
          try {
            list.forEach(({ name, value, options }) => store.set(name, value, options))
          } catch {
            /* вызов из серверного компонента — куки обновит proxy */
          }
        },
      },
    },
  )
}
