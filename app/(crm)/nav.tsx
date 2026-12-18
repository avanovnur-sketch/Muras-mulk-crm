'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'

/** Меню: текущий раздел подсвечен сразу после нажатия */
export function Nav({ items }: { items: { href: string; label: string }[] }) {
  const path = usePathname()
  const active = (href: string) => (href === '/' ? path === '/' : path === href || path.startsWith(href + '/'))
  return (
    <nav className="flex gap-1 overflow-x-auto px-2 pb-2 md:flex-col">
      {items.map((n) => (
        <Link
          key={n.href}
          href={n.href}
          aria-current={active(n.href) ? 'page' : undefined}
          className={`whitespace-nowrap rounded-lg px-3 py-2 text-sm hover:bg-brand-soft ${active(n.href) ? 'bg-brand-soft font-medium text-brand' : ''}`}
        >
          {n.label}
        </Link>
      ))}
    </nav>
  )
}
