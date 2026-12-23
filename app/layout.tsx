import type { Metadata } from 'next'
import { Inter } from 'next/font/google'
import './globals.css'
import ToastHost from '@/components/ToastHost'
import ConfirmHost from '@/components/ConfirmHost'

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
        <ConfirmHost />
      </body>
    </html>
  )
}



