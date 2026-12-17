import Link from 'next/link'
import { PRESETS, type Preset } from '@/lib/crm/period'

export function PeriodPicker({ path, preset, from, to }: { path: string; preset: Preset | null; from?: string; to?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      {(Object.keys(PRESETS) as Preset[]).map((k) => (
        <Link key={k} href={`${path}?p=${k}`} className={k === preset ? 'btn' : 'btn-ghost'}>{PRESETS[k]}</Link>
      ))}
      <form className="flex items-center gap-1">
        <input type="date" name="from" defaultValue={from} className="input w-36 py-1.5" />
        <span className="text-stone-400">—</span>
        <input type="date" name="to" defaultValue={to} className="input w-36 py-1.5" />
        <button className="btn-ghost">OK</button>
      </form>
    </div>
  )
}
