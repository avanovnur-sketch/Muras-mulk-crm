'use client'
import { useTransition } from 'react'
import { transferClient } from '../actions'

/** Назначить / передать менеджера прямо из списка клиентов */
export function Assign({ clientId, current, managers }: { clientId: string; current?: string | null; managers: { id: string; full_name: string }[] }) {
  const [pending, start] = useTransition()
  return (
    <select
      aria-label="Менеджер"
      value={current ?? ''}
      disabled={pending || !managers.length}
      title={managers.length ? 'Выберите, кому передать клиента' : 'Сначала добавьте менеджеров на странице «Сотрудники»'}
      onChange={(e) => {
        const fd = new FormData()
        fd.set('client_id', clientId)
        fd.set('manager_id', e.target.value)
        start(() => transferClient(fd))
      }}
      className={`input w-44 py-1 text-sm ${current ? '' : 'border-red-300 text-red-600'} ${pending ? 'opacity-50' : ''}`}
    >
      {!current && <option value="" disabled>не назначен — выбрать</option>}
      {managers.map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}
    </select>
  )
}
