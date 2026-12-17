import crypto from 'node:crypto'
import { ChannelError } from './types'

export const GRAPH = () => `https://graph.facebook.com/${process.env.META_GRAPH_VERSION || 'v23.0'}`

/** Проверка подписи X-Hub-Signature-256 (общая для WhatsApp, Instagram, Facebook, Threads). */
export function verifyMetaSignature(req: Request, rawBody: string, secret = process.env.META_APP_SECRET): boolean {
  const header = req.headers.get('x-hub-signature-256') || ''
  if (!secret || !header.startsWith('sha256=')) return false
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex')
  const got = header.slice(7)
  return got.length === expected.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected))
}

/** Подтверждение вебхука Meta: GET ?hub.mode=subscribe&hub.verify_token=...&hub.challenge=... */
export function metaHandshake(req: Request): Response | null {
  if (req.method !== 'GET') return null
  const u = new URL(req.url)
  if (u.searchParams.get('hub.mode') === 'subscribe' &&
      u.searchParams.get('hub.verify_token') === process.env.META_VERIFY_TOKEN) {
    return new Response(u.searchParams.get('hub.challenge') || '', { status: 200 })
  }
  return new Response('forbidden', { status: 403 })
}

export async function graph<T = any>(path: string, token: string, init?: { method?: string; body?: unknown; base?: string }): Promise<T> {
  const base = init?.base ?? GRAPH()
  const res = await fetch(`${base}/${path}`, {
    method: init?.method ?? (init?.body ? 'POST' : 'GET'),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: init?.body ? JSON.stringify(init.body) : undefined,
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) {
    const msg = json?.error?.message || `HTTP ${res.status}`
    // 4xx кроме 429 — повтор не поможет (нет прав, окно 24ч закрыто и т.п.)
    throw new ChannelError(`Meta API: ${msg}`, res.status >= 500 || res.status === 429)
  }
  return json as T
}

/** Messenger / Instagram Direct: entry[].messaging[] */
export function parseMessaging(network: 'instagram' | 'facebook', entry: any) {
  return (entry.messaging ?? [])
    .filter((m: any) => m.message && !m.message.is_echo && (m.message.text || m.message.attachments))
    .map((m: any) => ({
      network,
      kind: 'message' as const,
      accountId: String(entry.id),
      externalUserId: String(m.sender.id),
      threadId: String(m.sender.id),
      messageId: String(m.message.mid),
      text: m.message.text ?? '[вложение]',
      adId: m.message.referral?.ad_id ?? m.referral?.ad_id,
      postId: m.message.referral?.source ?? undefined,
      at: new Date(m.timestamp ?? Date.now()),
    }))
}
