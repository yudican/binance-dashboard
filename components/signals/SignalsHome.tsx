'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  Activity,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  FlaskConical,
  Radio,
  RefreshCw,
  Search,
} from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import LoginModal from '@/components/auth/LoginModal'
import NexetroSignalCard from './NexetroSignalCard'
import PlaceOrderModal from './PlaceOrderModal'
import AppHeader from './AppHeader'
import { useSimulation } from '@/hooks/useSimulation'
import { useSession } from '@/hooks/useSession'
import { binanceFetch } from '@/lib/binance'
import { cn } from '@/lib/utils'
import { refreshStatus, simStats, type NexetroSignal } from '@/lib/nexetro'

interface BoardData {
  signals: NexetroSignal[]
  updatedAt: number
  universe: number
  shortlisted: number
  sourceLabel: string
  error?: string
}

type SideFilter = 'all' | 'LONG' | 'SHORT'
type StatusFilter = 'all' | 'ready' | 'waiting'
type SortKey = 'score' | 'rr' | 'distance'

export default function SignalsHome() {
  const { ready, authed, get, set, clear } = useSession()
  const [data, setData] = useState<BoardData | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [ingestProtected, setIngestProtected] = useState<boolean | null>(null)
  const [side, setSide] = useState<SideFilter>('all')
  const [status, setStatus] = useState<StatusFilter>('all')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<SortKey>('score')
  const [loginOpen, setLoginOpen] = useState(false)
  const [placing, setPlacing] = useState<NexetroSignal | null>(null)
  const [now, setNow] = useState(Date.now())

  const load = useCallback(async (forceScan = false) => {
    setLoading(true)
    setLoadError(null)
    try {
      if (!forceScan) {
        const res = await fetch('/api/signals', { cache: 'no-store' })
        const json = await res.json()
        setIngestProtected(Boolean(json.ingestProtected))
        if (json.nexetro?.signals?.length) {
          setData({
            signals: json.nexetro.signals,
            updatedAt: json.nexetro.updatedAt,
            universe: json.nexetro.universe,
            shortlisted: json.nexetro.shortlisted,
            sourceLabel:
              json.nexetro.source === 'okx-fallback'
                ? 'Push cron 2 jam · data OKX (Binance geo-block)'
                : 'Push cron 2 jam · data Binance',
          })
          return
        }
      }
      const res = await fetch(`/api/scan${forceScan ? '?force=1' : ''}`, { cache: 'no-store' })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || `Scan gagal (${res.status})`)
      setData({
        signals: json.signals,
        updatedAt: json.scannedAt,
        universe: json.universe,
        shortlisted: json.shortlisted,
        sourceLabel:
          json.source === 'okx-fallback'
            ? 'Scan live · data OKX (Binance geo-block di server)'
            : 'Scan live · data Binance',
        error: json.error,
      })
    } catch (e: any) {
      setLoadError(e?.message || 'Gagal memuat sinyal')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  const boardSignals = useMemo(() => data?.signals ?? [], [data])
  const { sim, marks, lastTickAt, connected } = useSimulation(boardSignals)
  const stale = !connected || !lastTickAt || now - lastTickAt > 10_000
  const stats = simStats(sim)

  const signals = useMemo(() => {
    const list = (data?.signals ?? []).map((s) => ({
      ...s,
      status: refreshStatus(s, marks[s.symbol] ?? s.price, now),
    }))
    return list
      .filter((s) => s.status !== 'expired')
      .filter((s) => side === 'all' || s.side === side)
      .filter((s) => status === 'all' || s.status === status)
      .filter((s) => !query || s.symbol.includes(query.toUpperCase()))
      .sort((a, b) =>
        sort === 'score'
          ? b.score - a.score
          : sort === 'rr'
            ? b.rr - a.rr
            : Math.abs(a.distanceToZonePct) - Math.abs(b.distanceToZonePct)
      )
  }, [data, marks, now, side, status, query, sort])

  const all = data?.signals ?? []
  const readyCount = all.filter(
    (s) => refreshStatus(s, marks[s.symbol] ?? s.price, now) === 'ready'
  ).length

  async function handleLogin(apiKey: string, apiSecret: string) {
    // Verify the keys against Binance before saving the session.
    await binanceFetch('/fapi/v2/account', {}, apiKey, apiSecret)
    set(apiKey, apiSecret)
    setLoginOpen(false)
  }

  return (
    <main className="relative z-10 mx-auto min-h-screen max-w-[1500px] space-y-4 px-3 py-5 sm:px-4 sm:py-6 lg:px-6">
      <AppHeader active="sinyal" stale={stale} lastTickAt={lastTickAt}>
        <button
          onClick={() => load(true)}
          disabled={loading}
          className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-[13px] font-medium transition hover:border-primary/50 disabled:opacity-50"
        >
          <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
          Scan ulang
        </button>
        {ready &&
          (authed ? (
            <button
              onClick={clear}
              className="inline-flex h-9 items-center whitespace-nowrap rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 text-[13px] font-medium text-emerald-300"
              title="API Binance terhubung. Klik untuk putuskan sesi."
            >
              API terhubung
            </button>
          ) : (
            <button
              onClick={() => setLoginOpen(true)}
              className="inline-flex h-9 items-center whitespace-nowrap rounded-lg border border-primary/40 bg-primary/10 px-2.5 text-[13px] font-medium text-primary transition hover:bg-primary/20"
            >
              Login / connect API
            </button>
          ))}
      </AppHeader>

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat icon={<Radio />} label="Pair dipindai" value={data ? String(data.universe) : '—'} />
        <Stat
          icon={<Activity />}
          label="Sinyal siap / menunggu"
          value={data ? `${readyCount} / ${all.length - readyCount}` : '—'}
          tone="accent"
        />
        <Stat
          icon={<ArrowUpRight />}
          label="Long"
          value={String(all.filter((s) => s.side === 'LONG').length)}
          tone="good"
        />
        <Stat
          icon={<ArrowDownRight />}
          label="Short"
          value={String(all.filter((s) => s.side === 'SHORT').length)}
        />
      </section>

      <Link
        href="/simulasi"
        className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border bg-card/60 px-3.5 py-2.5 text-[13px] transition hover:border-primary/50"
      >
        <span className="inline-flex items-center gap-1.5 font-semibold">
          <FlaskConical className="h-4 w-4 text-primary" />
          Simulasi Live
        </span>
        <span className="text-muted-foreground">
          {stats.closed} trade · winrate {stats.closed ? `${stats.winrate.toFixed(0)}%` : '—'} ·
          total{' '}
          <span className={stats.totalR >= 0 ? 'font-semibold text-emerald-400' : 'font-semibold text-rose-400'}>
            {stats.totalR >= 0 ? '+' : ''}
            {stats.totalR.toFixed(2)}R
          </span>{' '}
          · jalan {stats.running} · menunggu fill {stats.waiting}
        </span>
        <span className="ml-auto inline-flex items-center gap-1 font-medium text-primary">
          Buka simulasi <ArrowRight className="h-3.5 w-3.5" />
        </span>
      </Link>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        <span>
          {data
            ? `Update sinyal terakhir ${new Date(data.updatedAt).toLocaleString('id-ID')} · ${data.sourceLabel} · shortlist likuid ${data.shortlisted} pair`
            : loading
              ? 'Memuat sinyal…'
              : 'Belum ada data sinyal'}
        </span>
        {ingestProtected === false && (
          <span
            className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-amber-300"
            title="Set SIGNAL_INGEST_TOKEN di server untuk melindungi jalur kirim sinyal"
          >
            Ingest terbuka · token belum di-set
          </span>
        )}
        {data?.error && <span className="text-amber-300">{data.error}</span>}
      </div>

      {loadError && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-300">
          {loadError}
        </div>
      )}

      <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex gap-1 rounded-xl border bg-card/60 p-1">
              {(
                [
                  ['all', 'Semua'],
                  ['LONG', 'Long'],
                  ['SHORT', 'Short'],
                ] as [SideFilter, string][]
              ).map(([key, label]) => (
                <FilterBtn key={key} active={side === key} onClick={() => setSide(key)}>
                  {label}
                </FilterBtn>
              ))}
            </div>
            <div className="inline-flex gap-1 rounded-xl border bg-card/60 p-1">
              {(
                [
                  ['all', 'Semua'],
                  ['ready', 'Siap'],
                  ['waiting', 'Menunggu'],
                ] as [StatusFilter, string][]
              ).map(([key, label]) => (
                <FilterBtn key={key} active={status === key} onClick={() => setStatus(key)}>
                  {label}
                </FilterBtn>
              ))}
            </div>
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Cari pair…"
                className="h-9 w-36 rounded-lg border bg-card/60 pl-8 pr-2 text-sm outline-none focus:border-primary/60"
              />
            </div>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as SortKey)}
              className="h-9 rounded-lg border bg-card/60 px-2 text-sm outline-none"
            >
              <option value="score">Sort: skor</option>
              <option value="rr">Sort: RR</option>
              <option value="distance">Sort: jarak zona</option>
            </select>
          </div>

          {signals.length ? (
            <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              {signals.map((s) => (
                <NexetroSignalCard
                  key={s.id}
                  signal={s}
                  livePrice={marks[s.symbol]}
                  authed={authed}
                  onPlace={setPlacing}
                />
              ))}
            </section>
          ) : (
            <div className="grid place-items-center rounded-xl border bg-muted/20 px-4 py-20 text-center text-sm text-muted-foreground">
              {loading
                ? 'Memindai semua pair…'
                : 'Tidak ada setup searah tren 4h dengan RR ≥ 2 saat ini. Lebih baik kosong daripada memaksakan counter-trend.'}
            </div>
          )}
      </div>

      <LoginModal open={loginOpen} onSubmit={handleLogin} />
      {placing && authed && (
        <PlaceOrderModal signal={placing} creds={get()} onClose={() => setPlacing(null)} />
      )}
    </main>
  )
}

function FilterBtn({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition',
        active ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
      )}
    >
      {children}
    </button>
  )
}

function Stat({
  icon,
  label,
  value,
  tone,
}: {
  icon: React.ReactNode
  label: string
  value: string
  tone?: 'good' | 'accent'
}) {
  return (
    <Card className="metric-glow overflow-hidden pt-6">
      <CardContent className="flex items-center gap-3 p-4">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-border bg-muted/30 text-muted-foreground [&>svg]:h-5 [&>svg]:w-5">
          {icon}
        </div>
        <div className="min-w-0">
          <div className="text-[11px] text-muted-foreground">{label}</div>
          <div
            className={cn(
              'font-mono text-xl font-black tracking-tight sm:text-2xl',
              tone === 'good' && 'text-emerald-400',
              tone === 'accent' && 'text-primary'
            )}
          >
            {value}
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
