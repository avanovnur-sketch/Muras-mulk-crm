'use server'
import { revalidatePath } from 'next/cache'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { callEdge } from '@/lib/crm/edge'
import { requireStaff, SETTINGS_ROLES } from '@/lib/crm/session'

/** Ошибка действия: вернуть сотрудника на ту же страницу с понятным сообщением вместо падения */
async function fail(message: string): Promise<never> {
  const ref = (await headers()).get('referer')
  let path = '/'
  try { if (ref) { const u = new URL(ref); u.searchParams.delete('err'); u.searchParams.delete('msg'); path = u.pathname + (u.search ? u.search + '&' : '?') } } catch { /* ignore */ }
  if (!path.endsWith('?') && !path.endsWith('&')) path += '?'
  redirect(`${path}err=${encodeURIComponent(friendly(message))}`)
}

function friendly(m: string) {
  if (/invalid input syntax for type uuid/i.test(m)) return 'Не выбрано значение в списке'
  if (/duplicate key|unique constraint/i.test(m)) return 'Такая запись уже есть'
  if (/violates row-level security|permission denied/i.test(m)) return 'Недостаточно прав для этого действия'
  return m
}

export async function signOut() {
  const { supabase } = await requireStaff()
  await supabase.auth.signOut()
  redirect('/login')
}

/** Ответ менеджера клиенту в любой соцсети */
export async function sendMessage(formData: FormData) {
  const { supabase } = await requireStaff()
  const conversationId = String(formData.get('conversation_id'))
  const text = String(formData.get('text') ?? '').trim()
  if (!text) return
  const { data: conv } = await supabase.from('conversations').select('id, client_id').eq('id', conversationId).single()
  if (!conv) return fail('Нет доступа к диалогу')
  // отправку делает серверная функция; там же бот замолкает — менеджер взял диалог
  const r = await callEdge('send_message', { conversation_id: conversationId, text })
  revalidatePath(`/clients/${conv.client_id}`)
  if (!r.ok) redirect(`/clients/${conv.client_id}?err=${encodeURIComponent(r.error ?? 'Ошибка отправки')}`)
}

export async function updateClient(formData: FormData) {
  const { supabase } = await requireStaff()
  const id = String(formData.get('id'))
  const fields = ['first_name', 'last_name', 'country', 'city', 'purchase_city', 'property_type', 'est_price',
    'down_payment_amount', 'employment', 'mortgage_term_years', 'preferred_call_time', 'needs', 'result', 'next_contact_at', 'stage_id', 'refusal_reason_id']
  const patch: Record<string, unknown> = {}
  for (const f of fields) {
    if (!formData.has(f)) continue
    const v = String(formData.get(f) ?? '').trim()
    patch[f] = v === '' ? null : v
  }
  if (patch.next_contact_at) patch.next_contact_at = new Date(String(patch.next_contact_at) + '+06:00').toISOString()
  const { error } = await supabase.from('clients').update(patch).eq('id', id)
  if (error) return fail(error.message)
  revalidatePath(`/clients/${id}`)
  revalidatePath('/pipeline')
}

export async function moveStage(formData: FormData) {
  const { supabase } = await requireStaff()
  const id = String(formData.get('id'))
  await supabase.from('clients').update({ stage_id: Number(formData.get('stage_id')) }).eq('id', id)
  revalidatePath('/pipeline')
  revalidatePath(`/clients/${id}`)
}

export async function addComment(formData: FormData) {
  const { supabase, me } = await requireStaff()
  const id = String(formData.get('client_id'))
  const body = String(formData.get('body') ?? '').trim()
  if (body) await supabase.from('client_comments').insert({ client_id: id, author_id: me.id, body })
  revalidatePath(`/clients/${id}`)
}

export async function transferClient(formData: FormData) {
  const { supabase } = await requireStaff()
  const id = String(formData.get('client_id'))
  const managerId = String(formData.get('manager_id') ?? '')
  if (!managerId) return fail('Выберите менеджера, которому передать клиента')
  const { error } = await supabase.rpc('transfer_client', { p_client: id, p_manager: managerId })
  if (error) return fail(error.message)
  revalidatePath(`/clients/${id}`)
  revalidatePath('/clients')
  revalidatePath('/pipeline')
}

/** Подключение аккаунта соцсети. Токен уходит в зашифрованное хранилище Vault через серверную функцию. */
export async function saveChannel(formData: FormData) {
  const { me } = await requireStaff()
  if (!SETTINGS_ROLES.includes(me.role)) return fail('Недостаточно прав')
  const rawSettings = String(formData.get('settings') ?? '').trim()
  const type = String(formData.get('type'))
  let accountId = String(formData.get('external_account_id') ?? '').trim()
  // Telegram: ID бота берётся из токена; браузер иногда подставляет сюда почту — игнорируем
  if (type === 'telegram' || accountId.includes('@')) accountId = ''
  const r = await callEdge('save_channel', {
    type,
    name: String(formData.get('name')),
    external_account_id: accountId,
    token: String(formData.get('token') ?? ''),
    settings: rawSettings ? JSON.parse(rawSettings) : {},
  })
  revalidatePath('/channels')
  const err = r.error && /duplicate key|unique constraint/i.test(r.error) ? 'Этот аккаунт уже подключён — он есть в списке ниже' : r.error
  if (err || r.warning) redirect('/channels?msg=' + encodeURIComponent(err ?? r.warning))
}

/** Секреты приложений Meta / VK / TikTok — в Vault через серверную функцию */
export async function saveAppSecret(formData: FormData) {
  const { me } = await requireStaff()
  if (!SETTINGS_ROLES.includes(me.role)) return fail('Недостаточно прав')
  const r = await callEdge('set_app_secret', { name: String(formData.get('name')), value: String(formData.get('value') ?? '') })
  revalidatePath('/channels')
  if (r.error) redirect('/channels?msg=' + encodeURIComponent(r.error))
}

export async function toggleChannel(formData: FormData) {
  const { supabase } = await requireStaff()
  await supabase.from('channels').update({ is_active: formData.get('active') === 'true' }).eq('id', String(formData.get('id')))
  revalidatePath('/channels')
}

export async function saveBotText(formData: FormData) {
  const { supabase, me } = await requireStaff()
  await supabase.from('bot_texts').upsert({
    key: String(formData.get('key')), lang: String(formData.get('lang')),
    body: String(formData.get('body')), updated_by: me.id, updated_at: new Date().toISOString(),
  })
  revalidatePath('/bot')
}

export async function addKeyword(formData: FormData) {
  const { supabase } = await requireStaff()
  const word = String(formData.get('word') ?? '').trim().toLowerCase()
  if (word) await supabase.from('bot_keywords').upsert({ word, lang: String(formData.get('lang')), is_active: true }, { onConflict: 'word,lang' })
  revalidatePath('/bot')
}

export async function removeKeyword(formData: FormData) {
  const { supabase } = await requireStaff()
  await supabase.from('bot_keywords').delete().eq('id', Number(formData.get('id')))
  revalidatePath('/bot')
}

// ================== Договоры и оплаты ==================

export async function addContract(formData: FormData) {
  const { supabase } = await requireStaff()
  const clientId = String(formData.get('client_id'))
  const { error } = await supabase.from('contracts').insert({
    client_id: clientId,
    number: String(formData.get('number') ?? '') || null,
    amount: Number(formData.get('amount')) || null,
    currency: String(formData.get('currency') ?? 'USD'),
    signed_at: String(formData.get('signed_at')),
  })
  if (error) return fail(error.message)
  revalidatePath(`/clients/${clientId}`)
}

export async function addPayment(formData: FormData) {
  const { supabase } = await requireStaff()
  const clientId = String(formData.get('client_id'))
  const contractId = String(formData.get('contract_id'))
  const { count } = await supabase.from('payments').select('id', { count: 'exact', head: true }).eq('contract_id', contractId)
  const { error } = await supabase.from('payments').insert({
    contract_id: contractId,
    amount: Number(formData.get('amount')),
    currency: String(formData.get('currency') ?? 'USD'),
    paid_at: String(formData.get('paid_at')),
    is_first: (count ?? 0) === 0,
  })
  if (error) return fail(error.message)
  revalidatePath(`/clients/${clientId}`)
}

// ================== Маркетинг и KPI ==================

const MARKETING_ROLES = ['owner', 'ceo', 'admin', 'marketer']
const PLAN_ROLES = ['owner', 'ceo', 'deputy', 'sales_head']

export async function addSpend(formData: FormData) {
  const { supabase, me } = await requireStaff()
  if (!MARKETING_ROLES.includes(me.role)) return fail('Недостаточно прав')
  const campaignId = String(formData.get('campaign_id') ?? '')
  let channel = String(formData.get('channel_type') ?? '')
  if (campaignId) {
    const { data } = await supabase.from('campaigns').select('channel_type').eq('id', campaignId).single()
    channel = data?.channel_type ?? channel
  }
  const newName = String(formData.get('new_campaign') ?? '').trim()
  let cid: string | null = campaignId || null
  if (!cid && newName) {
    const { data, error } = await supabase.from('campaigns').insert({ channel_type: channel, name: newName }).select('id').single()
    if (error) return fail(error.message)
    cid = data.id
  }
  const { error } = await supabase.from('ad_spend').insert({
    campaign_id: cid, channel_type: channel, spend_date: String(formData.get('spend_date')),
    amount: Number(formData.get('amount')), currency: 'USD', source: 'manual', created_by: me.id,
  })
  if (error) return fail(error.message)
  revalidatePath('/reports')
}

export async function savePlan(formData: FormData) {
  const { supabase, me } = await requireStaff()
  if (!PLAN_ROLES.includes(me.role)) return fail('Недостаточно прав')
  const num = (k: string) => (formData.get(k) ? Number(formData.get(k)) : null)
  const { error } = await supabase.from('kpi_plans').upsert({
    manager_id: String(formData.get('manager_id')),
    month: String(formData.get('month')) + '-01',
    target_leads: num('target_leads'),
    target_consultations: num('target_consultations'),
    target_visits: num('target_visits'),
    target_contracts: num('target_contracts'),
    bonus_rules: { per_contract: num('per_contract') ?? 0, plan_bonus: num('plan_bonus') ?? 0 },
  }, { onConflict: 'manager_id,month' })
  if (error) return fail(error.message)
  revalidatePath('/kpi')
}

// ================== Уведомления ==================

export async function markAllRead() {
  const { supabase, me } = await requireStaff()
  await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('user_id', me.id).is('read_at', null)
  revalidatePath('/notifications')
}

export async function saveSetting(formData: FormData) {
  const { supabase, me } = await requireStaff()
  if (!SETTINGS_ROLES.includes(me.role)) return fail('Недостаточно прав')
  const key = String(formData.get('key'))
  const allowed = ['company_whatsapp', 'wa_welcome_template', 'sla_reminder_minutes', 'sla_escalation_minutes', 'sla_auto_transfer', 'export_max_rows']
  if (!allowed.includes(key)) return fail('Нельзя менять эту настройку')
  const raw = String(formData.get('value') ?? '').trim()
  const value = /^(\d+|true|false)$/.test(raw) ? JSON.parse(raw) : raw
  await supabase.from('settings').upsert({ key, value, updated_at: new Date().toISOString() })
  revalidatePath('/bot')
}

/** Удалить подключённый аккаунт соцсети вместе с токеном (переписка и клиенты остаются) */
export async function deleteChannel(formData: FormData) {
  const { supabase, me } = await requireStaff()
  if (!SETTINGS_ROLES.includes(me.role)) return fail('Недостаточно прав')
  const { error } = await supabase.rpc('delete_channel', { p_channel: String(formData.get('id')) })
  revalidatePath('/channels')
  redirect('/channels?msg=' + encodeURIComponent(error ? error.message : 'Аккаунт удалён'))
}

/** WhatsApp: отправить одобренный шаблон (нужно, если клиент молчит больше 24 часов) */
export async function sendTemplate(formData: FormData) {
  const { supabase } = await requireStaff()
  const conversationId = String(formData.get('conversation_id'))
  const { data: conv } = await supabase.from('conversations').select('client_id').eq('id', conversationId).single()
  if (!conv) return fail('Нет доступа к диалогу')
  const params = String(formData.get('params') ?? '').split(';').map((x) => x.trim()).filter(Boolean)
  const r = await callEdge('send_template', {
    conversation_id: conversationId, template: String(formData.get('template') ?? ''), lang: String(formData.get('lang') ?? 'ru'), params,
  })
  revalidatePath(`/clients/${conv.client_id}`)
  if (r.error) redirect(`/clients/${conv.client_id}?err=${encodeURIComponent(r.error)}`)
}

// ================== Этапы воронки ==================

export async function saveStage(formData: FormData) {
  const { supabase, me } = await requireStaff()
  if (!SETTINGS_ROLES.includes(me.role)) return fail('Недостаточно прав')
  const { error } = await supabase.from('pipeline_stages').update({
    name_ru: String(formData.get('name_ru')).trim(),
    name_ky: String(formData.get('name_ky')).trim(),
    sort_order: Number(formData.get('sort_order')),
    is_active: formData.get('is_active') === 'on',
  }).eq('id', Number(formData.get('id')))
  if (error) return fail(error.message)
  revalidatePath('/bot')
  revalidatePath('/pipeline')
}

export async function addStage(formData: FormData) {
  const { supabase, me } = await requireStaff()
  if (!SETTINGS_ROLES.includes(me.role)) return fail('Недостаточно прав')
  const name = String(formData.get('name_ru') ?? '').trim()
  if (!name) return
  const { error } = await supabase.from('pipeline_stages').insert({
    code: `custom_${Date.now()}`, name_ru: name, name_ky: String(formData.get('name_ky') ?? '').trim() || name,
    sort_order: Number(formData.get('sort_order')) || 500, is_extra: formData.get('is_extra') === 'on',
  })
  if (error) return fail(error.message)
  revalidatePath('/bot')
  revalidatePath('/pipeline')
}
