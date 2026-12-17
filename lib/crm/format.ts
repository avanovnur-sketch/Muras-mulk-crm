export const fmtDate = (s?: string | null) =>
  s ? new Date(s).toLocaleString('ru-RU', { timeZone: 'Asia/Bishkek', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'

export const fullName = (c: { first_name?: string | null; last_name?: string | null; public_no?: number }) =>
  [c.first_name, c.last_name].filter(Boolean).join(' ') || `Клиент #${c.public_no ?? ''}`
