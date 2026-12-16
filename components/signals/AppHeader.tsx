'use client'

import Link from 'next/link'
import { FlaskConical, Gem, LayoutDashboard, Radar } from 'lucide-react'
import { cn } from '@/lib/utils'

export type AppSection = 'sinyal' | 'simulasi' | 'dashboard'

const NAV: { key: AppSection; href: string; label: string; icon: typeof Radar }[] = [
  { key: 'sinyal', href: '/', label: 'Sinyal', icon: Radar },
  { key: 'simulasi', href: '/simulasi', label: 'Simulasi', icon: FlaskConical },
  { key: 'dashboard', href: '/dashboard', label: 'Dashboard akun', icon: LayoutDashboard },
]

export default function AppHeader({
  active,
  stale,
  lastTickAt,
  children,
}: {
  active: AppSection
  stale: boolean
  lastTickAt: number | null
  children?: React.ReactNode
}) {
  return (
    <header className="flex flex-col gap-3 rounded-2xl border bg-black/40 p-3 backdrop-blur-xl lg:flex-row lg:items-center lg:justify-between">
      <div className="flex min-w-0 items-center gap-3">
        <div className="orange-glow grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-primary/70 bg-primary/10 text-primary">
          <Gem className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <h1 className="truncate text-base font-bold tracking-wide">
            FUTURES<span className="text-primary">DESK</span>
            <span className="ml-2 font-medium text-muted-foreground">Sinyal Nexetro</span>
          </h1>
          <p className="truncate text-[11px] text-muted-foreground">
            Tren 4h + pullback semua pair USDT-M · update 2 jam · harga realtime
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <nav className="inline-flex gap-1 rounded-xl border bg-card/60 p-1" aria-label="Utama">
          {NAV.map(({ key, href, label, icon: Icon }) => (
            <Link
              key={key}
              href={href}
              aria-current={active === key ? 'page' : undefined}
              className={cn(
                'inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition',
                active === key
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </Link>
          ))}
        </nav>
        <span
          className={cn(
            'inline-flex h-9 items-center gap-2 whitespace-nowrap rounded-lg border px-2.5 text-[11px] font-medium',
            stale
              ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
              : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
          )}
          title={lastTickAt ? `Tick terakhir ${new Date(lastTickAt).toLocaleTimeString()}` : ''}
        >
          <span
            className={cn('h-2 w-2 rounded-full', stale ? 'bg-rose-400' : 'animate-pulse bg-emerald-400')}
          />
          {stale
            ? `Stale${lastTickAt ? ` · ${new Date(lastTickAt).toLocaleTimeString()}` : ''}`
            : `Live · ${lastTickAt ? new Date(lastTickAt).toLocaleTimeString() : ''}`}
        </span>
        {children}
      </div>
    </header>
  )
}
