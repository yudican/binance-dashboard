'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Gem,
  LayoutDashboard,
  Radio,
  RefreshCw,
  Search,
} from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import LoginModal from '@/components/auth/LoginModal'
import NexetroSignalCard from './NexetroSignalCard'
import PlaceOrderModal from './PlaceOrderModal'
import SimulationPanel from './SimulationPanel'
import { useLiveMarks } from '@/hooks/useMarkPrices'
import { useSession } from '@/hooks/useSession'
import { binanceFetch } from '@/lib/binance'
import { cn } from '@/lib/utils'
import {
  advanceSim,
  refreshStatus,
  simFromSignal,
  type NexetroSignal,
  type SimTrade,
} from '@/lib/nexetro'

const SIM_KEY = 'nexetro-sim-v1'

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
  const [sim, setSim] = useState<SimTrade[]>([])
  const [now, setNow] = useState(Date.now())
  const simLoaded = useRef(false)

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

  // Simulation persistence (browser-local, works without login).
  useEffect(() => {
    try {
      const raw = localStorage.getItem(SIM_KEY)
      if (raw) setSim(JSON.parse(raw))
    } catch {
      /* ignore */
    }
    simLoaded.current = true
  }, [])

  useEffect(() => {
    if (!data || !simLoaded.current) return
    setSim((prev) => {
      const known = new Set(prev.map((t) => t.id))
      const fresh = data.signals.map(simFromSignal).filter((t) => !known.has(t.id))
      return fresh.length ? [...fresh, ...prev].slice(0, 200) : prev
    })
  }, [data])

  const symbols = useMemo(() => {
    const set = new Set<string>()
    data?.signals.forEach((s) => set.add(s.symbol))
    sim.forEach((t) => {
      if (!t.closedAt) set.add(t.symbol)
    })
    return Array.from(set)
  }, [data, sim])

  const { marks, lastTickAt, connected } = useLiveMarks(symbols)
  const stale = !connected || !lastTickAt || now - lastTickAt > 10_000

  useEffect(() => {
    if (!Object.keys(marks).length) return
    setSim((prev) => {
      let changed = false
      const next = prev.map((t) => {
        const price = marks[t.symbol]
        if (price === undefined || t.closedAt) return t
        const advanced = advanceSim(t, price, Date.now())
        if (advanced !== t) changed = true
        return advanced
      })
      return changed ? next : prev
    })
  }, [marks])

  useEffect(() => {
    if (simLoaded.current) {
      try {
        localStorage.setItem(SIM_KEY, JSON.stringify(sim))
      } catch {
        /* ignore */
      }
    }
  }, [sim])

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
    <main className="relative z-10 mx-auto min-h-screen max-w-[1500px] space-y-5 px-3 py-6 sm:px-4 sm:py-8 lg:px-6 lg:py-10">
      <header className="flex flex-col gap-3 rounded-2xl border bg-black/40 p-3 backdrop-blur-xl sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="orange-glow grid h-11 w-11 place-items-center rounded-xl border border-primary/70 bg-primary/10 text-primary">
            <Gem className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-base font-bold tracking-wide sm:text-lg">
              FUTURES<span className="text-primary">DESK</span>
              <span className="ml-2 text-muted-foreground">Sinyal Nexetro</span>
            </h1>
            <p className="text-xs text-muted-foreground">
              Setup tren 4h + pullback semua pair USDT-M · update sinyal tiap 2 jam · harga
              realtime
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={cn(
              'inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-xs font-medium',
              stale
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
            )}
            title={lastTickAt ? `Tick terakhir ${new Date(lastTickAt).toLocaleTimeString()}` : ''}
          >
            <span
              className={cn(
                'h-2 w-2 rounded-full',
                stale ? 'bg-rose-400' : 'animate-pulse bg-emerald-400'
              )}
            />
            {stale
              ? `Harga stale${lastTickAt ? ` · tick ${new Date(lastTickAt).toLocaleTimeString()}` : ''}`
              : `Live · ${lastTickAt ? new Date(lastTickAt).toLocaleTimeString() : ''}`}
          </span>
          <button
            onClick={() => load(true)}
            disabled={loading}
            className="inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-sm font-medium transition hover:border-primary/50 disabled:opacity-50"
          >
            <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
            Scan ulang
          </button>
          {ready &&
            (authed ? (
              <button
                onClick={clear}
                className="inline-flex h-10 items-center rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 text-sm font-medium text-emerald-300"
                title="API Binance terhubung. Klik untuk putuskan sesi."
              >
                API terhubung
              </button>
            ) : (
              <button
                onClick={() => setLoginOpen(true)}
                className="inline-flex h-10 items-center rounded-lg border border-primary/40 bg-primary/10 px-3 text-sm font-medium text-primary transition hover:bg-primary/20"
              >
                Login / connect API
              </button>
            ))}
          <Link
            href="/dashboard"
            className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border px-3 text-sm font-medium transition hover:border-primary/50"
          >
            <LayoutDashboard className="h-4 w-4" />
            Dashboard akun
          </Link>
        </div>
      </header>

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

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>
          {data
            ? `Update sinyal terakhir ${new Date(data.updatedAt).toLocaleString('id-ID')} · ${data.sourceLabel} · shortlist likuid ${data.shortlisted} pair`
            : loading
              ? 'Memuat sinyal…'
              : 'Belum ada data sinyal'}
        </span>
        {ingestProtected === false && (
          <span className="text-amber-300">
            Peringatan: ingest sinyal terbuka (SIGNAL_INGEST_TOKEN belum di-set di server).
          </span>
        )}
        {data?.error && <span className="text-amber-300">{data.error}</span>}
      </div>

      {loadError && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-300">
          {loadError}
        </div>
      )}

      <div className="grid items-start gap-5 xl:grid-cols-[1fr_380px]">
        <div className="space-y-4">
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
                  ['all', 'Semua status'],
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
            <section className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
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

        <SimulationPanel trades={sim} marks={marks} onReset={() => setSim([])} />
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
