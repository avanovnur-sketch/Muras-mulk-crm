import type { Connector, InboundEvent } from './types'
import { ChannelError } from './types'

/**
 * YouTube — только комментарии (личных сообщений у YouTube нет).
 * Вебхуков на комментарии YouTube не даёт, поэтому /api/cron опрашивает канал раз в 5 минут.
 * Токен: OAuth-токен владельца канала (scope youtube.force-ssl). Аккаунт = channel id (UC...).
 */
const API = 'https://www.googleapis.com/youtube/v3'

async function yt(token: string, path: string, body?: unknown) {
  const res = await fetch(`${API}/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const j = await res.json().catch(() => ({}))
  if (!res.ok) throw new ChannelError(`YouTube: ${j?.error?.message ?? res.status}`, res.status >= 500 || res.status === 429)
  return j
}

export const youtube: Connector & { listComments(ctx: { channel: any; token: string }): Promise<InboundEvent[]> } = {
  network: 'youtube',
  caps: { directMessages: false, comments: true, leadForms: false, privateReplyToComment: false },

  verify: () => false, // входящих вебхуков нет
  parse: () => [],

  async listComments(ctx) {
    const chId = ctx.channel.external_account_id
    const j = await yt(ctx.token, `commentThreads?part=snippet&allThreadsRelatedToChannelId=${chId}&order=time&maxResults=50`)
    return (j.items ?? [])
      .map((t: any) => t.snippet?.topLevelComment)
      .filter((c: any) => c && c.snippet?.authorChannelId?.value !== chId)
      .map((c: any): InboundEvent => ({
        network: 'youtube', kind: 'comment', accountId: chId,
        externalUserId: c.snippet.authorChannelId?.value ?? c.snippet.authorDisplayName,
        displayName: c.snippet.authorDisplayName,
        threadId: c.snippet.videoId, messageId: c.id, commentId: c.id, postId: c.snippet.videoId,
        text: c.snippet.textOriginal, at: new Date(c.snippet.publishedAt),
      }))
  },

  async replyToComment(ctx, commentId, text) {
    await yt(ctx.token, 'comments?part=snippet', { snippet: { parentId: commentId, textOriginal: text } })
  },
}
