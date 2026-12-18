import { redirect } from 'next/navigation'
import { NETWORK_INFO } from '@/lib/channels'
import type { Network } from '@/lib/channels/types'
import { requireStaff, SETTINGS_ROLES } from '@/lib/crm/session'
import { headers } from 'next/headers'
import { instagramAuthorizeUrl } from '@/lib/channels/instagram-oauth'
import { FUNCTIONS_URL } from '@/lib/crm/edge'
import { deleteChannel, saveAppSecret, saveChannel, toggleChannel } from '../actions'
import { DeleteButton } from './confirm-delete'

export const dynamic = 'force-dynamic'

/** Подсказки по подключению каждой соцсети */
const HOWTO: Record<Network, { account: string; token: string; settings?: string; webhook: string; note?: string }> = {
  whatsapp: { account: 'Phone number ID (WhatsApp Manager → API Setup)', token: 'Постоянный токен системного пользователя Meta', webhook: '/webhooks/whatsapp', note: 'В приложении Meta: WhatsApp → Configuration → Webhook, поле messages. Verify token — см. «Ключи для кабинетов соцсетей» выше.' },
  instagram: { account: 'Instagram user ID (IG Business)', token: 'Токен страницы Facebook или Instagram-токен', settings: '{"page_id":"…"}  или  {"api":"instagram_login"}', webhook: '/webhooks/instagram', note: 'Нужны разрешения instagram_manage_messages, instagram_manage_comments — проходят проверку Meta (App Review).' },
  facebook: { account: 'Page ID', token: 'Токен страницы (Page access token)', webhook: '/webhooks/facebook', note: 'Подписать страницу на поля messages, feed, leadgen. Lead Ads из Instagram тоже приходят сюда.' },
  telegram: { account: 'заполнится сам', token: 'Токен бота от @BotFather', webhook: '/webhooks/telegram', note: 'Вебхук ставится автоматически. Чтобы ловить комментарии канала — добавьте бота админом в группу обсуждения.' },
  tiktok: { account: 'Business ID / Advertiser ID', token: 'Access token TikTok for Business', webhook: '/webhooks/tiktok', note: 'Lead Ads и комментарии — через Business API. Личные сообщения доступны не всем — подайте заявку в TikTok заранее.' },
  youtube: { account: 'ID канала (UC…)', token: 'OAuth-токен владельца канала', webhook: '— (опрос каждые 5 минут)', note: 'Личных сообщений у YouTube нет. Бот отвечает в комментариях и даёт ссылку на WhatsApp.' },
  threads: { account: 'Threads user ID', token: 'Threads access token', webhook: '/webhooks/threads', note: 'Только ответы под постами, личных сообщений через API нет.' },
  vk: { account: 'ID сообщества (без минуса)', token: 'Ключ доступа сообщества', webhook: '/webhooks/vk', note: 'Управление → Работа с API → Callback API: события message_new, wall_reply_new, lead_forms_new.' },
  ok: { account: 'ID группы', token: 'Токен бота группы', webhook: '/webhooks/ok?key=OK_WEBHOOK_KEY', note: 'Подписка через /graph/me/subscribe.' },
  website: { account: 'Название сайта (любое)', token: 'не нужен', webhook: '/webhooks/website', note: 'Форма отправляет POST с полями name, phone, message, utm_campaign и заголовком x-form-key.' },
  wazzup: { account: '', token: 'API-ключ Wazzup (Настройки → Интеграции → API)', webhook: 'ставится автоматически', note: 'Самый простой способ: в кабинете wazzup24.com нажмите «Добавить канал» → Instagram (или WhatsApp) и войдите в аккаунт. Затем вставьте сюда API-ключ Wazzup — сообщения сразу пойдут в CRM, бот начнёт отвечать.' },
}

const APP_SECRETS: [string, string][] = [
  ['INSTAGRAM_APP_ID', 'Instagram App ID (для кнопки «Войти через Instagram»)'],
  ['INSTAGRAM_APP_SECRET', 'Instagram App Secret'],
  ['META_APP_SECRET', 'App Secret приложения Meta (WhatsApp, Instagram, Facebook)'],
  ['THREADS_APP_SECRET', 'App Secret приложения Threads (если отдельное)'],
  ['VK_CONFIRMATION_CODE', 'VK: строка подтверждения Callback API'],
  ['VK_SECRET', 'VK: секретный ключ Callback API'],
  ['TIKTOK_APP_SECRET', 'TikTok: App Secret'],
]

export default async function ChannelsPage({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const { msg } = await searchParams
  const { supabase, me } = await requireStaff()
  if (!SETTINGS_ROLES.includes(me.role)) redirect('/')
  const [{ data: channels }, { data: status }, { data: pub }] = await Promise.all([
    supabase.from('channels').select('id, type, name, external_account_id, is_active, vault_secret_id').order('created_at'),
    supabase.rpc('app_config_status'),
    supabase.rpc('app_config_public'),
  ])
  const isSet = new Set(((status ?? []) as { name: string }[]).map((r) => r.name))
  const cfg = (pub ?? {}) as Record<string, string>
  const base = FUNCTIONS_URL()
  const h = await headers()
  const origin = `${h.get('x-forwarded-proto') ?? 'https'}://${h.get('x-forwarded-host') ?? h.get('host')}`
  const igRedirect = `${origin}/channels/instagram`
  const igLogin = cfg.INSTAGRAM_APP_ID ? instagramAuthorizeUrl(cfg.INSTAGRAM_APP_ID, igRedirect, me.id) : null

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Соцсети и номера</h1>
        <p className="text-sm text-stone-500">Подключите все аккаунты компании. В каждой соцсети можно добавить несколько аккаунтов или номеров.</p>
      </div>
      {msg && <div className={`rounded-lg p-3 text-sm ${(msg === 'Аккаунт удалён' || msg.includes('✅')) ? 'bg-green-50 text-green-800' : 'bg-amber-50 text-amber-900'}`}>{msg}</div>}

      <section className="card space-y-3">
        <h2 className="font-semibold">Ключи для кабинетов соцсетей</h2>
        <div className="grid gap-2 text-xs md:grid-cols-3">
          <div><div className="label">Verify token (Meta: WhatsApp, Instagram, Facebook, Threads)</div><code className="block break-all rounded bg-stone-100 p-2">{cfg.META_VERIFY_TOKEN ?? '—'}</code></div>
          <div><div className="label">Ключ формы сайта (заголовок x-form-key)</div><code className="block break-all rounded bg-stone-100 p-2">{cfg.WEBSITE_FORM_KEY ?? '—'}</code></div>
          <div><div className="label">Ключ вебхука Одноклассников (?key=)</div><code className="block break-all rounded bg-stone-100 p-2">{cfg.OK_WEBHOOK_KEY ?? '—'}</code></div>
        </div>
        <h3 className="pt-2 text-sm font-semibold">Секреты приложений</h3>
        <div className="grid gap-2 md:grid-cols-2">
          {APP_SECRETS.map(([name, label]) => (
            <form key={name} action={saveAppSecret} className="flex items-end gap-2">
              <input type="hidden" name="name" value={name} />
              <label className="flex-1"><span className="label">{label} {isSet.has(name) ? '· задан 🔒' : ''}</span>
                <input name="value" type="password" autoComplete="off" placeholder={isSet.has(name) ? 'заменить…' : 'вставьте значение'} className="input" /></label>
              <button className="btn-ghost">OK</button>
            </form>
          ))}
        </div>
      </section>

      <div className="grid gap-4 xl:grid-cols-2">
        {(['wazzup', ...(Object.keys(NETWORK_INFO) as Network[]).filter((x) => x !== 'wazzup')] as Network[]).map((n) => {
          const info = NETWORK_INFO[n]
          const h = HOWTO[n]
          const mine = (channels ?? []).filter((c) => c.type === n)
          const via = n === 'instagram' || n === 'whatsapp' ? (channels ?? []).some((c) => c.type === 'wazzup' && c.is_active) : false
          return (
            <section key={n} className="card space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 text-lg font-semibold">
                    <span className="h-3 w-3 rounded-full" style={{ background: info.color }} />{info.title}
                  </div>
                  <div className="text-sm text-stone-500">{info.what}</div>
                </div>
                <span className={`badge ${mine.some((m) => m.is_active) || via ? 'bg-green-100 text-green-800' : 'bg-stone-100 text-stone-500'}`}>
                  {mine.some((m) => m.is_active) ? 'подключено' : via ? 'через Wazzup' : 'не подключено'}
                </span>
              </div>

              <div className="rounded-lg bg-stone-50 p-2 text-xs">
                {n === 'wazzup' && <a href="https://wazzup24.com" target="_blank" rel="noreferrer" className="btn mb-2 bg-[#7B4DFF]">Открыть Wazzup24</a>}
                <div><b>Адрес вебхука:</b> <code className="break-all">{h.webhook.startsWith('/') ? base + h.webhook : h.webhook}</code></div>
                {h.note && <div className="mt-1 text-stone-600">{h.note}</div>}
              </div>

              {mine.map((c) => (
                <div key={c.id} className="flex items-center justify-between rounded-lg border border-stone-200 p-2 text-sm">
                  <div>
                    <div className="font-medium">{c.name}</div>
                    <div className="text-xs text-stone-500">ID: {c.external_account_id ?? '—'} · токен {c.vault_secret_id ? 'сохранён 🔒' : 'не задан'}</div>
                  </div>
                  <div className="flex gap-1">
                    <form action={toggleChannel}>
                      <input type="hidden" name="id" value={c.id} />
                      <input type="hidden" name="active" value={String(!c.is_active)} />
                      <button className="btn-ghost text-xs">{c.is_active ? 'Отключить' : 'Включить'}</button>
                    </form>
                    <form action={deleteChannel}>
                      <input type="hidden" name="id" value={c.id} />
                      <DeleteButton name={c.name} />
                    </form>
                  </div>
                </div>
              ))}

              {n === 'instagram' && (
                <div className="rounded-lg border border-pink-200 bg-pink-50 p-3 text-sm">
                  {igLogin ? (
                    <a href={igLogin} className="btn bg-[#E1306C]">Войти через Instagram</a>
                  ) : (
                    <span className="text-stone-600">Чтобы появилась кнопка <b>«Войти через Instagram»</b>, впишите Instagram App ID и App Secret в «Секреты приложений» выше.</span>
                  )}
                  <div className="mt-1 text-xs text-stone-500">Откроется страница Instagram — войдите в аккаунт компании своим логином и паролем. CRM получит только доступ к сообщениям, пароль остаётся у Instagram. Адрес возврата для настроек приложения Meta: <code>{igRedirect}</code></div>
                </div>
              )}
              <details>
                <summary className="cursor-pointer text-sm font-medium text-brand">+ Добавить аккаунт {n === 'instagram' ? 'вручную (токен)' : ''}</summary>
                <form action={saveChannel} className="mt-2 space-y-2" autoComplete="off">
                  <input type="hidden" name="type" value={n} />
                  <input name="name" required placeholder={`Название, напр. «${info.title} основной»`} className="input" />
                  {n !== 'telegram' && n !== 'wazzup' && <input name="external_account_id" placeholder={h.account} className="input" autoComplete="off" data-1p-ignore data-lpignore="true" />}
                  {h.token !== 'не нужен' && <input name="token" type="password" placeholder={h.token} className="input" autoComplete="new-password" data-1p-ignore data-lpignore="true" />}
                  {h.settings && <input name="settings" placeholder={h.settings} className="input font-mono text-xs" />}
                  <button className="btn">Подключить</button>
                </form>
              </details>
            </section>
          )
        })}
      </div>
    </div>
  )
}
