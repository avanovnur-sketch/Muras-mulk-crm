'use client'

/** Кнопка удаления с подтверждением */
export function DeleteButton({ name }: { name: string }) {
  return (
    <button
      className="btn-ghost text-xs text-red-700"
      onClick={(e) => {
        if (!confirm(`Удалить «${name}»? Токен будет стёрт, восстановить нельзя. Переписка и клиенты останутся.`)) e.preventDefault()
      }}
    >
      Удалить
    </button>
  )
}
