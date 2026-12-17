import { after } from 'next/server'
import { connectors, isNetwork } from '@/lib/channels'
import { processWebhookEvent } from '@/lib/crm/process'
import { supabaseAdmin } from '@/lib/supabase/admin'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ network: string }> }

/** Подтверждение вебхука (Meta: hub.challenge) */
export async function GET(req: Request, { params }: Ctx) {
  const { network } = await params
  if (!isNetwork(network)) return new Response('not found', { status: 404 })
  return connectors[network].handshake?.(req, '') ?? new Response('ok')
}

/**
 * Единый приём вебхуков всех соцсетей: /api/webhooks/whatsapp, /instagram, /facebook,
 * /telegram?bot=ID, /tiktok, /threads, /vk, /ok?key=..., /website
 * Сначала сохраняем событие в базу и сразу отвечаем 200, обрабатываем после ответа.
 */
export async function POST(req: Request, { params }: Ctx) {
  const { network } = await params
  if (!isNetwork(network)) return new Response('not found', { status: 404 })
  const connector = connectors[network]
  const raw = await req.text()

  const hs = connector.handshake?.(req, raw)
  if (hs) return hs
  if (!(await connector.verify(req, raw))) return new Response('bad signature', { status: 401 })

  let payload: any
  try {
    payload = raw ? JSON.parse(raw) : {}
  } catch {
    // формы сайта могут прийти как x-www-form-urlencoded
    payload = Object.fromEntries(new URLSearchParams(raw))
  }
  if (network === 'telegram') payload.__bot = new URL(req.url).searchParams.get('bot')

  const { data, error } = await (supabaseAdmin() as any)
    .from('webhook_events').insert({ channel_type: network, payload }).select('id').single()
  if (error) return new Response('db error', { status: 500 }) // соцсеть повторит доставку

  after(() => processWebhookEvent(data.id, network, payload))
  // VK ждёт строго "ok"
  return new Response('ok', { status: 200 })
}
