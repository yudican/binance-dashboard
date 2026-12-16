'use client'

import { ArrowDownRight, ArrowUpRight, Lock, Zap } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import { refreshStatus, type NexetroSignal } from '@/lib/nexetro'

export function fmtPrice(n: number) {
  const abs = Math.abs(n)
  const dec = abs >= 100 ? 2 : abs >= 1 ? 4 : 6
  return n.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec })
}

/** Compact price for tight rows: fewer decimals, never wraps. */
export function fmtPriceShort(n: number) {
  const abs = Math.abs(n)
  const dec = abs >= 10000 ? 0 : abs >= 100 ? 2 : abs >= 0.1 ? 4 : 6
  return n.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec })
}

const STATUS_LABEL = {
  ready: 'Siap · di zona',
  waiting: 'Menunggu pullback',
  expired: 'Kedaluwarsa',
} as const

export default function NexetroSignalCard({
  signal,
  livePrice,
  authed,
  onPlace,
}: {
  signal: NexetroSignal
  livePrice?: number
  authed: boolean
  onPlace: (s: NexetroSignal) => void
}) {
  const long = signal.side === 'LONG'
  const price = livePrice ?? signal.price
  const status = refreshStatus(signal, price, Date.now())
  const inZone = price >= signal.entryZone[0] && price <= signal.entryZone[1]
  const distPct = inZone
    ? 0
    : price > signal.entryZone[1]
      ? ((price - signal.entryZone[1]) / price) * 100
      : ((price - signal.entryZone[0]) / price) * 100
  const disabled = !authed || status === 'expired'

  return (
    <Card className="flex h-full flex-col gap-2.5 p-3.5 transition hover:border-primary/40">
      {/* Header: pair + side/grade, status */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <div
            className={cn(
              'grid h-8 w-8 shrink-0 place-items-center rounded-lg border',
              long
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
            )}
          >
            {long ? <ArrowUpRight className="h-4 w-4" /> : <ArrowDownRight className="h-4 w-4" />}
          </div>
          <div className="min-w-0">
            <div className="flex items-baseline gap-1.5">
              <span className="truncate font-mono text-sm font-bold tracking-tight">
                {signal.symbol}
              </span>
              <span
                className={cn(
                  'shrink-0 rounded-full border px-1.5 py-px text-[10px] font-bold',
                  long
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                )}
              >
                {signal.side} {signal.grade}·{signal.score}
              </span>
            </div>
            <div className="truncate text-[11px] text-muted-foreground">
              Tren 4h {long ? 'naik' : 'turun'} · vol ${(signal.quoteVolume / 1e6).toFixed(0)}jt
            </div>
          </div>
        </div>
        <span
          className={cn(
            'shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-medium',
            status === 'ready'
              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
              : status === 'waiting'
                ? 'border-primary/30 bg-primary/10 text-primary'
                : 'border-border bg-muted/40 text-muted-foreground'
          )}
        >
          {STATUS_LABEL[status]}
          {status === 'waiting' && ` ${distPct >= 0 ? '+' : ''}${distPct.toFixed(2)}%`}
        </span>
      </div>

      {/* Live price + RR */}
      <div className="flex items-end justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1 text-[10px] uppercase tracking-wide text-muted-foreground">
            {livePrice !== undefined && (
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
            )}
            {livePrice !== undefined ? 'Harga live' : 'Harga scan'}
          </div>
          <div className="truncate font-mono text-lg font-black leading-tight">
            {fmtPriceShort(price)}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">RR</div>
          <div className="font-mono text-lg font-black leading-tight text-primary">
            {signal.rr.toFixed(2)}
          </div>
        </div>
      </div>

      {/* Levels: one tidy row, no wrapping */}
      <div className="grid grid-cols-3 divide-x divide-border rounded-lg border bg-muted/20 py-2">
        <Level label="Entry" value={fmtPriceShort(signal.entry)} />
        <Level label="Stop loss" value={fmtPriceShort(signal.stopLoss)} tone="bad" />
        <Level label="Take profit" value={fmtPriceShort(signal.takeProfit)} tone="good" />
      </div>
      <div className="-mt-1 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span className="truncate font-mono">
          Zona {fmtPriceShort(signal.entryZone[0])}–{fmtPriceShort(signal.entryZone[1])}
        </span>
        <span className="shrink-0" title="Pengelolaan: floating +1,5R SL ke breakeven, +2R SL ke +0,5R">
          BE {fmtPriceShort(signal.breakevenAt)} · +0,5R {fmtPriceShort(signal.lockHalfRAt)}
        </span>
      </div>

      {/* Reasons: one line, rest expandable */}
      <details className="group text-[11px] leading-relaxed text-muted-foreground">
        <summary className="cursor-pointer list-none truncate marker:hidden [&::-webkit-details-marker]:hidden">
          {signal.reasons[0]}
          <span className="ml-1 text-primary/80 group-open:hidden">detail</span>
        </summary>
        <ul className="mt-1 space-y-0.5">
          {signal.reasons.slice(1, 3).map((r, i) => (
            <li key={i}>· {r}</li>
          ))}
          <li>
            · Pengelolaan: +1,5R (harga {fmtPriceShort(signal.breakevenAt)}) SL → breakeven · +2R (
            {fmtPriceShort(signal.lockHalfRAt)}) SL → +0,5R
          </li>
        </ul>
      </details>

      <button
        disabled={disabled}
        onClick={() => onPlace(signal)}
        title={
          !authed
            ? 'Login dan connect API Binance dulu untuk memasang posisi'
            : status === 'expired'
              ? 'Sinyal kedaluwarsa'
              : 'Pasang limit order + SL/TP di Binance'
        }
        className={cn(
          'mt-auto inline-flex h-9 items-center justify-center gap-2 rounded-lg text-[13px] font-semibold transition',
          disabled
            ? 'cursor-not-allowed border bg-muted/30 text-muted-foreground'
            : long
              ? 'bg-emerald-500 text-white hover:bg-emerald-400'
              : 'bg-rose-500 text-white hover:bg-rose-400'
        )}
      >
        {!authed ? <Lock className="h-3.5 w-3.5" /> : <Zap className="h-3.5 w-3.5" />}
        {!authed ? 'Pasang posisi · login dulu' : 'Pasang posisi 1 klik'}
      </button>
    </Card>
  )
}

function Level({
  label,
  value,
  tone,
}: {
  label: string
  value: string
  tone?: 'good' | 'bad'
}) {
  return (
    <div className="min-w-0 px-2 text-center">
      <div className="truncate text-[10px] uppercase tracking-wide text-muted-foreground">
        {label}
      </div>
      <div
        className={cn(
          'truncate font-mono text-[13px] font-semibold',
          tone === 'good' && 'text-emerald-400',
          tone === 'bad' && 'text-rose-400'
        )}
        title={value}
      >
        {value}
      </div>
    </div>
  )
}
