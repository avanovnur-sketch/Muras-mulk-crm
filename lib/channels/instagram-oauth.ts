import { ChannelError } from './types'

/**
 * «Войти через Instagram» (Instagram API with Instagram Login).
 * Пользователь вводит логин и пароль на странице Instagram, CRM получает только токен.
 */
export const IG_SCOPES = 'instagram_business_basic,instagram_business_manage_messages,instagram_business_manage_comments'

export function instagramAuthorizeUrl(appId: string, redirectUri: string, state: string) {
  const u = new URL('https://www.instagram.com/oauth/authorize')
  u.searchParams.set('enable_fb_login', '0')
  u.searchParams.set('force_authentication', '1')
  u.searchParams.set('client_id', appId)
  u.searchParams.set('redirect_uri', redirectUri)
  u.searchParams.set('response_type', 'code')
  u.searchParams.set('scope', IG_SCOPES)
  u.searchParams.set('state', state)
  return u.toString()
}

async function j(res: Response) {
  const data = await res.json().catch(() => ({}))
  if (!res.ok || data.error || data.error_message) {
    throw new ChannelError(`Instagram: ${data.error_message ?? data.error?.message ?? res.status}`, false)
  }
  return data
}

/** Код → короткий токен → долгий токен (60 дней) → профиль → подписка на вебхуки */
export async function instagramConnect(opts: { appId: string; appSecret: string; code: string; redirectUri: string; version?: string }) {
  const v = opts.version || 'v23.0'
  const form = new URLSearchParams({
    client_id: opts.appId, client_secret: opts.appSecret, grant_type: 'authorization_code',
    redirect_uri: opts.redirectUri, code: opts.code.replace(/#_$/, ''),
  })
  const short = await j(await fetch('https://api.instagram.com/oauth/access_token', { method: 'POST', body: form }))
  const longUrl = new URL('https://graph.instagram.com/access_token')
  longUrl.searchParams.set('grant_type', 'ig_exchange_token')
  longUrl.searchParams.set('client_secret', opts.appSecret)
  longUrl.searchParams.set('access_token', short.access_token)
  const long = await j(await fetch(longUrl))
  const meUrl = new URL(`https://graph.instagram.com/${v}/me`)
  meUrl.searchParams.set('fields', 'user_id,username,name')
  meUrl.searchParams.set('access_token', long.access_token)
  const me = await j(await fetch(meUrl))
  const subUrl = new URL(`https://graph.instagram.com/${v}/${me.user_id ?? me.id}/subscribed_apps`)
  subUrl.searchParams.set('subscribed_fields', 'messages,comments')
  subUrl.searchParams.set('access_token', long.access_token)
  await j(await fetch(subUrl, { method: 'POST' }))
  return {
    token: long.access_token as string,
    expiresAt: new Date(Date.now() + Number(long.expires_in ?? 5184000) * 1000).toISOString(),
    accountId: String(me.user_id ?? me.id),
    username: String(me.username ?? ''),
  }
}

/** Продление долгого токена (раз в несколько недель) */
export async function instagramRefresh(token: string) {
  const u = new URL('https://graph.instagram.com/refresh_access_token')
  u.searchParams.set('grant_type', 'ig_refresh_token')
  u.searchParams.set('access_token', token)
  const r = await j(await fetch(u))
  return { token: r.access_token as string, expiresAt: new Date(Date.now() + Number(r.expires_in ?? 5184000) * 1000).toISOString() }
}
