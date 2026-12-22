import type { Metadata } from 'next'
import { Inter } from 'next/font/google'
import './globals.css'
import ToastHost from '@/components/ToastHost'

const inter = Inter({ subsets: ['latin'] })

export const metadata: Metadata = {
  title: 'Team Master',
  description: 'Player and Financial Management System for Team Master',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en">
      <body className={`${inter.className} bg-tm-bg`}>
        {children}
        <ToastHost />
      </body>
    </html>
  )
}



