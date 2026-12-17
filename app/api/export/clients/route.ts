import ExcelJS from 'exceljs'
import { NETWORK_INFO } from '@/lib/channels'
import type { Network } from '@/lib/channels/types'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { supabaseServer } from '@/lib/supabase/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const EXPORT_ROLES = ['owner', 'ceo', 'deputy', 'sales_head', 'admin']

/** Выгрузка клиентов в Excel. Ограничена по ролям и числу строк, каждая выгрузка пишется в журнал (п.17). */
export async function GET(req: Request) {
  const supabase = await supabaseServer()
  const { data: claims } = await supabase.auth.getClaims()
  const uid = claims?.claims?.sub
  if (!uid) return new Response('unauthorized', { status: 401 })
  const { data: me } = await supabase.from('profiles').select('role, is_active').eq('id', uid).single()
  const { data: override } = await (supabaseAdmin() as any).from('permission_overrides').select('allowed').eq('user_id', uid).eq('permission', 'export.excel').maybeSingle()
  const allowed = override ? override.allowed : EXPORT_ROLES.includes(me?.role)
  if (!me?.is_active || !allowed) return new Response('Недостаточно прав для выгрузки', { status: 403 })

  const { data: limitRow } = await supabase.from('settings').select('value').eq('key', 'export_max_rows').single()
  const limit = Number(limitRow?.value ?? 1000)

  const sp = new URL(req.url).searchParams
  let q = supabase.from('clients')
    .select('public_no, first_name, last_name, phone_e164, first_channel, country, city, purchase_city, est_price, down_payment_amount, employment, mortgage_term_years, created_at, next_contact_at, result, pipeline_stages(name_ru), profiles!clients_manager_id_fkey(full_name), campaigns:first_campaign_id(name)')
    .is('deleted_at', null).order('created_at', { ascending: false }).limit(limit)
  if (sp.get('net')) q = q.eq('first_channel', sp.get('net')!)
  if (sp.get('stage')) q = q.eq('stage_id', Number(sp.get('stage')))
  if (sp.get('mgr') === 'none') q = q.is('manager_id', null)
  else if (sp.get('mgr')) q = q.eq('manager_id', sp.get('mgr')!)
  const { data: rows, error } = await q
  if (error) return new Response(error.message, { status: 500 })

  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Клиенты')
  ws.columns = [
    { header: '№', key: 'no', width: 8 }, { header: 'Имя', key: 'name', width: 24 }, { header: 'Телефон', key: 'phone', width: 16 },
    { header: 'Источник', key: 'src', width: 14 }, { header: 'Кампания', key: 'camp', width: 20 }, { header: 'Этап', key: 'stage', width: 20 },
    { header: 'Менеджер', key: 'mgr', width: 20 }, { header: 'Страна', key: 'country', width: 12 }, { header: 'Город', key: 'city', width: 14 },
    { header: 'Город покупки', key: 'pcity', width: 14 }, { header: 'Стоимость', key: 'price', width: 12 }, { header: 'Взнос', key: 'down', width: 12 },
    { header: 'Работа', key: 'emp', width: 14 }, { header: 'Срок, лет', key: 'term', width: 10 },
    { header: 'Дата обращения', key: 'created', width: 18 }, { header: 'След. контакт', key: 'next', width: 18 }, { header: 'Результат', key: 'result', width: 24 },
  ]
  ws.getRow(1).font = { bold: true }
  ws.views = [{ state: 'frozen', ySplit: 1 }]
  for (const r of (rows ?? []) as any[]) {
    ws.addRow({
      no: r.public_no, name: [r.first_name, r.last_name].filter(Boolean).join(' '), phone: r.phone_e164,
      src: NETWORK_INFO[r.first_channel as Network]?.title, camp: r.campaigns?.name, stage: r.pipeline_stages?.name_ru,
      mgr: r.profiles?.full_name, country: r.country, city: r.city, pcity: r.purchase_city, price: r.est_price != null ? Number(r.est_price) : null,
      down: r.down_payment_amount != null ? Number(r.down_payment_amount) : null, emp: r.employment, term: r.mortgage_term_years,
      created: r.created_at ? new Date(r.created_at) : null, next: r.next_contact_at ? new Date(r.next_contact_at) : null, result: r.result,
    })
  }
  ws.getColumn('created').numFmt = 'dd.mm.yyyy hh:mm'
  ws.getColumn('next').numFmt = 'dd.mm.yyyy hh:mm'
  ws.autoFilter = { from: 'A1', to: 'Q1' }

  await (supabaseAdmin() as any).from('audit_log').insert({
    actor_id: uid, action: 'export.excel', entity: 'clients', details: { rows: rows?.length ?? 0, filters: Object.fromEntries(sp) },
    ip: req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || null,
  })

  const buf = await wb.xlsx.writeBuffer()
  const date = new Date(Date.now() + 6 * 3.6e6).toISOString().slice(0, 10)
  return new Response(buf, {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="clients-${date}.xlsx"`,
    },
  })
}
