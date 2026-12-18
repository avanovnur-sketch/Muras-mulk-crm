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
    <div
      className="grid grid-cols-2 gap-1.5 pb-4 md:[grid-template-columns:repeat(var(--cols),minmax(0,1fr))]"
      style={{ ['--cols' as string]: stages.length }}
    >
      {stages.map((s) => {
        const list = items.filter((c) => c.stageId === s.id)
        return (
          <div
            key={s.id}
            onDragOver={(e) => { e.preventDefault(); e.currentTarget.classList.add('ring-2') }}
            onDragLeave={(e) => e.currentTarget.classList.remove('ring-2')}
            onDrop={(e) => { e.preventDefault(); e.currentTarget.classList.remove('ring-2'); drop(e.dataTransfer.getData('text/plain'), s.id) }}
            className={`min-w-0 rounded-lg p-1.5 ring-brand/40 ${s.extra ? 'bg-stone-200/60' : 'bg-brand-soft'}`}
          >
            <div className="flex items-start justify-between gap-1 px-0.5 pb-1.5 text-xs font-semibold leading-tight">
              <span className="min-w-0 break-words">{s.name}</span><span className="text-stone-500">{list.length}</span>
            </div>
            <div className="min-h-16 space-y-1.5">
              {list.slice(0, 100).map((c) => (
                <div
                  key={c.id}
                  draggable
                  onDragStart={(e) => e.dataTransfer.setData('text/plain', c.id)}
                  className="cursor-grab rounded-md bg-white p-1.5 text-xs shadow-sm active:cursor-grabbing"
                >
                  <Link href={`/clients/${c.id}`} className="block truncate font-medium hover:underline">{c.name}</Link>
                  <div className="truncate text-[11px] text-stone-500">{c.phone ?? 'без номера'}</div>
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-0.5 text-[11px]">
                    {c.net && <span className="badge truncate px-1 text-[10px] text-white" style={{ background: c.net.color }}>{c.net.title}</span>}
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
