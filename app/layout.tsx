import type { Metadata, Viewport } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'Мурас Мүлк — CRM',
  description: 'Заявки из соцсетей, WhatsApp и воронка продаж',
}
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#0f5c4c' }

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru">
      <body>{children}</body>
    </html>
  )
}
