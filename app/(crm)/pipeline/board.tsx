'use client'
import Link from 'next/link'
import { useOptimistic, useTransition } from 'react'
import { moveStage } from '../actions'

type Card = { id: string; name: string; phone: string | null; net?: { title: string; color: string }; manager?: string; next?: string | null; stageId: number }
type Stage = { id: number; name: string; extra: boolean }

/** Воронка: карточки перетаскиваются мышкой между этапами (на телефоне — выбор этапа) */
export function Board({ stages, cards }: { stages: Stage[]; cards: Card[] }) {
  const [, start] = useTransition()
  const [items, move] = useOptimistic(cards, (state, m: { id: string; stageId: number }) =>
    state.map((c) => (c.id === m.id ? { ...c, stageId: m.stageId } : c)))

  const drop = (id: string, stageId: number) => {
    const card = items.find((c) => c.id === id)
    if (!card || card.stageId === stageId) return
    start(async () => {
      move({ id, stageId })
      const fd = new FormData()
      fd.set('id', id)
      fd.set('stage_id', String(stageId))
      await moveStage(fd)
    })
  }

  return (
    <div className="grid grid-cols-1 gap-3 pb-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
      {stages.map((s) => {
        const list = items.filter((c) => c.stageId === s.id)
        return (
          <div
            key={s.id}
            onDragOver={(e) => { e.preventDefault(); e.currentTarget.classList.add('ring-2') }}
            onDragLeave={(e) => e.currentTarget.classList.remove('ring-2')}
            onDrop={(e) => { e.preventDefault(); e.currentTarget.classList.remove('ring-2'); drop(e.dataTransfer.getData('text/plain'), s.id) }}
            className={`min-w-0 rounded-xl p-2 ring-brand/40 ${s.extra ? 'bg-stone-200/60' : 'bg-brand-soft'}`}
          >
            <div className="flex items-center justify-between gap-2 px-1 pb-2 text-sm font-semibold">
              <span className="min-w-0 truncate">{s.name}</span><span className="text-stone-500">{list.length}</span>
            </div>
            <div className="min-h-12 max-h-[60vh] space-y-2 overflow-y-auto">
              {list.slice(0, 100).map((c) => (
                <div
                  key={c.id}
                  draggable
                  onDragStart={(e) => e.dataTransfer.setData('text/plain', c.id)}
                  className="cursor-grab rounded-lg bg-white p-2 text-sm shadow-sm active:cursor-grabbing"
                >
                  <Link href={`/clients/${c.id}`} className="block truncate font-medium hover:underline">{c.name}</Link>
                  <div className="truncate text-xs text-stone-500">{c.phone ?? 'без номера'}</div>
                  <div className="mt-1 flex items-center justify-between gap-1 text-xs">
                    {c.net && <span className="badge text-white" style={{ background: c.net.color }}>{c.net.title}</span>}
                    <span className="truncate text-stone-500">{c.manager ?? '—'}</span>
                  </div>
                  {c.next && <div className="mt-1 text-xs text-amber-700">⏰ {c.next}</div>}
                  <select
                    aria-label="Этап"
                    value={c.stageId}
                    onChange={(e) => drop(c.id, Number(e.target.value))}
                    className="input mt-2 py-1 text-xs md:hidden"
                  >
                    {stages.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                  </select>
                </div>
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}
