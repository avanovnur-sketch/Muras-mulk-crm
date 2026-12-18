/** Показывается сразу при переходе между разделами, пока сервер готовит страницу */
export default function Loading() {
  return (
    <div className="animate-pulse space-y-4" aria-busy="true" aria-label="Загрузка">
      <div className="h-8 w-64 rounded-lg bg-stone-200" />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-24 rounded-xl bg-stone-200/70" />)}
      </div>
      <div className="h-64 rounded-xl bg-stone-200/60" />
    </div>
  )
}
