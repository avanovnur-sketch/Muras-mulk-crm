'use server'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { connectors } from '@/lib/channels'
import { telegram } from '@/lib/channels/telegram'
import type { Network } from '@/lib/channels/types'
import { sendToConversation } from '@/lib/crm/send'
import { requireStaff, SETTINGS_ROLES } from '@/lib/crm/session'
import { supabaseAdmin } from '@/lib/supabase/admin'

export async function signOut() {
  const { supabase } = await requireStaff()
  await supabase.auth.signOut()
  redirect('/login')
}

/** Ответ менеджера клиенту в любой соцсети */
export async function sendMessage(formData: FormData) {
  const { supabase, me } = await requireStaff()
  const conversationId = String(formData.get('conversation_id'))
  const text = String(formData.get('text') ?? '').trim()
  if (!text) return
  // проверка прав: диалог должен быть виден сотруднику (RLS)
  const { data: conv } = await supabase.from('conversations').select('id, client_id').eq('id', conversationId).single()
  if (!conv) throw new Error('Нет доступа к диалогу')
  // менеджер взял диалог — бот замолкает
  await (supabaseAdmin() as any).from('conversations').update({ bot_active: false }).eq('id', conversationId)
  const r = await sendToConversation({ conversationId, text, sender: 'staff', staffId: me.id })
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
  if (error) throw new Error(error.message)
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
  const { error } = await supabase.rpc('transfer_client', { p_client: id, p_manager: String(formData.get('manager_id')) })
  if (error) throw new Error(error.message)
  revalidatePath(`/clients/${id}`)
}

/** Подключение аккаунта соцсети. Токен уходит в зашифрованное хранилище Vault. */
export async function saveChannel(formData: FormData) {
  const { supabase, me } = await requireStaff()
  if (!SETTINGS_ROLES.includes(me.role)) throw new Error('Недостаточно прав')
  const type = String(formData.get('type')) as Network
  if (!(type in connectors)) throw new Error('Неизвестная соцсеть')
  const token = String(formData.get('token') ?? '').trim()
  let settings: Record<string, unknown> = {}
  const rawSettings = String(formData.get('settings') ?? '').trim()
  if (rawSettings) settings = JSON.parse(rawSettings)
  let accountId = String(formData.get('external_account_id') ?? '').trim()
  // Telegram: id бота — часть токена до двоеточия
  if (type === 'telegram' && token && !accountId) accountId = token.split(':')[0]

  const { data: ch, error } = await supabase.from('channels').insert({
    type, name: String(formData.get('name')), external_account_id: accountId || null, settings,
  }).select('id').single()
  if (error) throw new Error(error.message)

  if (token) {
    await (supabaseAdmin() as any).rpc('set_channel_secret', { p_channel: ch.id, p_secret: token })
    if (type === 'telegram' && process.env.APP_URL) {
      await telegram.setWebhook(token, `${process.env.APP_URL}/api/webhooks/telegram?bot=${accountId}`)
    }
  }
  await (supabaseAdmin() as any).from('audit_log').insert({ actor_id: me.id, action: 'channel.connect', entity: 'channel', entity_id: ch.id, details: { type } })
  revalidatePath('/channels')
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
  if (error) throw new Error(error.message)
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
  if (error) throw new Error(error.message)
  revalidatePath(`/clients/${clientId}`)
}

// ================== Маркетинг и KPI ==================

const MARKETING_ROLES = ['owner', 'ceo', 'admin', 'marketer']
const PLAN_ROLES = ['owner', 'ceo', 'deputy', 'sales_head']

export async function addSpend(formData: FormData) {
  const { supabase, me } = await requireStaff()
  if (!MARKETING_ROLES.includes(me.role)) throw new Error('Недостаточно прав')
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
    if (error) throw new Error(error.message)
    cid = data.id
  }
  const { error } = await supabase.from('ad_spend').insert({
    campaign_id: cid, channel_type: channel, spend_date: String(formData.get('spend_date')),
    amount: Number(formData.get('amount')), currency: 'USD', source: 'manual', created_by: me.id,
  })
  if (error) throw new Error(error.message)
  revalidatePath('/reports')
}

export async function savePlan(formData: FormData) {
  const { supabase, me } = await requireStaff()
  if (!PLAN_ROLES.includes(me.role)) throw new Error('Недостаточно прав')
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
  if (error) throw new Error(error.message)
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
  if (!SETTINGS_ROLES.includes(me.role)) throw new Error('Недостаточно прав')
  const key = String(formData.get('key'))
  const allowed = ['company_whatsapp', 'wa_welcome_template', 'sla_reminder_minutes', 'sla_escalation_minutes', 'sla_auto_transfer', 'export_max_rows']
  if (!allowed.includes(key)) throw new Error('Нельзя менять эту настройку')
  const raw = String(formData.get('value') ?? '').trim()
  const value = /^(\d+|true|false)$/.test(raw) ? JSON.parse(raw) : raw
  await supabase.from('settings').upsert({ key, value, updated_at: new Date().toISOString() })
  revalidatePath('/bot')
}
