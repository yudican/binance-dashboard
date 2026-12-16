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

const STATUS_LABEL = {
  ready: 'Siap · harga di zona',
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
    <Card className="flex h-full flex-col gap-3 p-4 transition hover:border-primary/40 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div
            className={cn(
              'grid h-9 w-9 shrink-0 place-items-center rounded-lg border',
              long
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
            )}
          >
            {long ? <ArrowUpRight className="h-5 w-5" /> : <ArrowDownRight className="h-5 w-5" />}
          </div>
          <div>
            <div className="font-mono text-sm font-bold tracking-tight">{signal.symbol}</div>
            <div className="text-[11px] text-muted-foreground">
              Tren 4h {long ? 'naik' : 'turun'} · vol 24h $
              {(signal.quoteVolume / 1e6).toFixed(0)}jt
            </div>
          </div>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <span
            className={cn(
              'rounded-full border px-2 py-0.5 text-[10px] font-bold tracking-wide',
              long
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
            )}
          >
            {signal.side} · {signal.grade} · {signal.score}
          </span>
          <span
            className={cn(
              'rounded-full border px-2 py-0.5 text-[10px] font-medium',
              status === 'ready'
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : status === 'waiting'
                  ? 'border-primary/30 bg-primary/10 text-primary'
                  : 'border-border bg-muted/40 text-muted-foreground'
            )}
          >
            {STATUS_LABEL[status]}
            {status === 'waiting' && ` · ${distPct >= 0 ? '+' : ''}${distPct.toFixed(2)}%`}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 text-center">
        <Cell
          label={livePrice !== undefined ? 'Harga live' : 'Harga scan'}
          value={fmtPrice(price)}
          pulse={livePrice !== undefined}
        />
        <Cell label="RR" value={signal.rr.toFixed(2)} accent />
        <Cell
          label="Zona entry"
          value={`${fmtPrice(signal.entryZone[0])} – ${fmtPrice(signal.entryZone[1])}`}
        />
        <Cell label="Entry limit" value={fmtPrice(signal.entry)} />
        <Cell label="Stop loss" value={fmtPrice(signal.stopLoss)} tone="bad" />
        <Cell label="Take profit" value={fmtPrice(signal.takeProfit)} tone="good" />
      </div>

      <div className="rounded-lg border bg-muted/20 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
        Pengelolaan: floating +1,5R (harga {fmtPrice(signal.breakevenAt)}) SL → breakeven · +2R (
        {fmtPrice(signal.lockHalfRAt)}) SL → +0,5R
      </div>

      <ul className="space-y-1 text-[11px] leading-relaxed text-muted-foreground">
        {signal.reasons.slice(0, 3).map((r, i) => (
          <li key={i}>· {r}</li>
        ))}
      </ul>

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
          'mt-auto inline-flex h-10 items-center justify-center gap-2 rounded-lg text-sm font-semibold transition',
          disabled
            ? 'cursor-not-allowed border bg-muted/30 text-muted-foreground'
            : long
              ? 'bg-emerald-500 text-white hover:bg-emerald-400'
              : 'bg-rose-500 text-white hover:bg-rose-400'
        )}
      >
        {!authed ? <Lock className="h-4 w-4" /> : <Zap className="h-4 w-4" />}
        {!authed ? 'Pasang posisi · login dulu' : 'Pasang posisi 1 klik'}
      </button>
    </Card>
  )
}

function Cell({
  label,
  value,
  tone,
  accent,
  pulse,
}: {
  label: string
  value: string
  tone?: 'good' | 'bad'
  accent?: boolean
  pulse?: boolean
}) {
  return (
    <div className="rounded-lg border bg-muted/20 px-1.5 py-2">
      <div className="flex items-center justify-center gap-1 text-[10px] uppercase tracking-wide text-muted-foreground">
        {pulse && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />}
        {label}
      </div>
      <div
        className={cn(
          'mt-0.5 break-all font-mono text-xs font-semibold sm:text-[13px]',
          accent && 'text-primary',
          tone === 'good' && 'text-emerald-400',
          tone === 'bad' && 'text-rose-400'
        )}
      >
        {value}
      </div>
    </div>
  )
}
