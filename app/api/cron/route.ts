import { connectors } from '@/lib/channels'
import { tiktok } from '@/lib/channels/tiktok'
import { youtube } from '@/lib/channels/youtube'
import { ingestEvent } from '@/lib/crm/ingest'
import { processWebhookEvent } from '@/lib/crm/process'
import { loadChannel, sendToConversation } from '@/lib/crm/send'
import { supabaseAdmin } from '@/lib/supabase/admin'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Фоновые задачи — вызывать каждые 1–5 минут (Vercel Cron / Render Cron / Supabase pg_cron + pg_net):
 *  1. Повтор необработанных вебхуков (если API соцсети или база были недоступны)
 *  2. Повтор отправки сообщений из очереди
 *  3. Опрос комментариев YouTube и TikTok (у них нет вебхуков на комментарии)
 * SLA 5/15 минут считается в самой базе (pg_cron → sla_check()).
 */
export async function GET(req: Request) {
  if (req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return new Response('unauthorized', { status: 401 })
  }
  const db = supabaseAdmin() as any
  const report = { webhooks: 0, outbox: 0, polled: 0, errors: [] as string[] }

  // 1. вебхуки
  const { data: failed } = await db.from('webhook_events').select('id, channel_type, payload')
    .neq('status', 'done').lt('attempts', 5).lt('received_at', new Date(Date.now() - 60_000).toISOString())
    .order('received_at').limit(50)
  for (const w of failed ?? []) { await processWebhookEvent(w.id, w.channel_type, w.payload); report.webhooks++ }

  // 2. очередь исходящих
  const { data: queued } = await db.from('outbox').select('*').eq('status', 'pending')
    .lte('next_try_at', new Date().toISOString()).order('id').limit(50)
  for (const o of queued ?? []) {
    await db.from('outbox').update({ status: 'sending' }).eq('id', o.id)
    const r = await sendToConversation({ conversationId: o.conversation_id, ...o.payload })
    if (r.ok) await db.from('outbox').update({ status: 'done' }).eq('id', o.id)
    else {
      const attempts = o.attempts + 1
      // queued=true значит sendToConversation уже поставил новую запись — эту закрываем
      await db.from('outbox').update({
        status: r.queued || attempts >= 8 ? 'failed' : 'pending', attempts, last_error: r.error,
        next_try_at: new Date(Date.now() + 2 ** attempts * 60_000).toISOString(),
      }).eq('id', o.id)
    }
    report.outbox++
  }

  // 3. опрос комментариев
  const { data: polled } = await db.from('channels').select('id, type').in('type', ['youtube', 'tiktok']).eq('is_active', true)
  for (const ch of polled ?? []) {
    try {
      const { channel, token } = await loadChannel(ch.id)
      const list = ch.type === 'youtube' ? await youtube.listComments({ channel, token }) : await tiktok.listComments({ channel, token })
      for (const ev of list) { await ingestEvent(ev); report.polled++ }
    } catch (e) { report.errors.push(`${ch.type}: ${(e as Error).message}`) }
  }

  void connectors
  return Response.json(report)
}
