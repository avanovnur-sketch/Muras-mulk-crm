import { NextResponse } from 'next/server'
import { callEdge } from '@/lib/crm/edge'
import { supabaseServer } from '@/lib/supabase/server'

/** Сюда Instagram возвращает после входа: обмениваем код на токен в серверной функции */
export async function GET(req: Request) {
  const url = new URL(req.url)
  const origin = `${req.headers.get('x-forwarded-proto') ?? url.protocol.replace(':', '')}://${req.headers.get('x-forwarded-host') ?? req.headers.get('host')}`
  const back = (msg: string) => NextResponse.redirect(`${origin}/channels?msg=${encodeURIComponent(msg)}`)
  const supabase = await supabaseServer()
  const { data } = await supabase.auth.getClaims()
  const uid = data?.claims?.sub
  if (!uid) return NextResponse.redirect(`${origin}/login`)
  if (url.searchParams.get('error')) return back('Instagram: вход отменён — ' + (url.searchParams.get('error_description') ?? url.searchParams.get('error')))
  // защита: вернуться должен тот же сотрудник, который нажал кнопку
  if (url.searchParams.get('state') !== uid) return back('Ссылка входа устарела, нажмите «Войти через Instagram» ещё раз')
  const code = url.searchParams.get('code')
  if (!code) return back('Instagram не вернул код входа')
  const r = await callEdge('instagram_connect', { code, redirect_uri: `${origin}/channels/instagram` })
  return back(r.error ? r.error : `Instagram @${r.username ?? ''} подключён ✅`)
}
