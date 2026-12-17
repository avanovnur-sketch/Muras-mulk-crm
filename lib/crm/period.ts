/** Периоды отчётов в часовом поясе Бишкека (UTC+6) */
const TZ_OFFSET_MS = 6 * 3600 * 1000

export const PRESETS = { day: 'День', week: 'Неделя', month: 'Месяц', year: 'Год' } as const
export type Preset = keyof typeof PRESETS

function bishkekMidnight(d: Date) {
  const local = new Date(d.getTime() + TZ_OFFSET_MS)
  local.setUTCHours(0, 0, 0, 0)
  return new Date(local.getTime() - TZ_OFFSET_MS)
}

export function resolvePeriod(sp: { p?: string; from?: string; to?: string }) {
  if (sp.from && sp.to) {
    const from = new Date(sp.from + 'T00:00:00+06:00')
    const to = new Date(new Date(sp.to + 'T00:00:00+06:00').getTime() + 86400000)
    return { from, to, preset: null as Preset | null, label: `${sp.from} — ${sp.to}` }
  }
  const preset = (sp.p && sp.p in PRESETS ? sp.p : 'month') as Preset
  const now = new Date()
  const today = bishkekMidnight(now)
  const local = new Date(today.getTime() + TZ_OFFSET_MS)
  let from = today
  if (preset === 'week') from = new Date(today.getTime() - ((local.getUTCDay() + 6) % 7) * 86400000)
  if (preset === 'month') from = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - TZ_OFFSET_MS)
  if (preset === 'year') from = new Date(Date.UTC(local.getUTCFullYear(), 0, 1) - TZ_OFFSET_MS)
  return { from, to: new Date(today.getTime() + 86400000), preset, label: PRESETS[preset] }
}

export const n0 = (v: unknown) => (v == null ? '—' : Number(v).toLocaleString('ru-RU'))
export const money = (v: unknown) => (v == null ? '—' : '$' + Number(v).toLocaleString('ru-RU', { maximumFractionDigits: 2 }))
export const pct = (v: unknown) => (v == null ? '—' : `${v}%`)
