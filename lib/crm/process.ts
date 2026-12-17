import 'server-only'
import { connectors } from '../channels'
import type { Network } from '../channels/types'
import { supabaseAdmin } from '../supabase/admin'
import { ingestEvent } from './ingest'

const db = () => supabaseAdmin() as any

/** Обработать сохранённый вебхук. При ошибке он останется в очереди и будет повторён из /api/cron. */
export async function processWebhookEvent(id: number, network: Network, payload: unknown) {
  try {
    const events = connectors[network].parse(payload)
    for (const ev of events) await ingestEvent(ev)
    await db().from('webhook_events').update({ status: 'done', processed_at: new Date().toISOString() }).eq('id', id)
  } catch (e) {
    const { data } = await db().from('webhook_events').select('attempts').eq('id', id).single()
    await db().from('webhook_events').update({
      status: 'failed', attempts: (data?.attempts ?? 0) + 1, last_error: String((e as Error).message).slice(0, 1000),
    }).eq('id', id)
    console.error(`[webhook ${network}#${id}]`, e)
  }
}
