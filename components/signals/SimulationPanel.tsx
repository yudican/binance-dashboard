'use client'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import { simStats, type SimTrade } from '@/lib/nexetro'
import { fmtPrice } from './NexetroSignalCard'

const STATUS_LABEL: Record<SimTrade['status'], string> = {
  'waiting-fill': 'Menunggu fill',
  running: 'Berjalan',
  'be-locked': 'BE terkunci',
  'half-r-locked': '+0,5R terkunci',
  tp: 'TP',
  sl: 'SL',
  breakeven: 'Keluar BE/+0,5R',
  expired: 'Kedaluwarsa',
}

/**
 * Live paper simulation panel: every pushed signal is tracked as if filled
 * when price touches its entry zone, with Nexetro management rules.
 */
export default function SimulationPanel({
  trades,
  marks,
  onReset,
  limit = 30,
  columns = false,
}: {
  trades: SimTrade[]
  marks: Record<string, number>
  onReset: () => void
  limit?: number
  columns?: boolean
}) {
  const stats = simStats(trades)
  const sorted = [...trades].sort((a, b) => b.createdAt - a.createdAt).slice(0, limit)

  return (
    <Card className="h-full">
      <CardHeader className="flex-row items-center justify-between space-y-0">
        <CardTitle className="text-base">Simulasi Live</CardTitle>
        <button
          onClick={onReset}
          className="text-[11px] text-muted-foreground transition hover:text-foreground"
        >
          Reset
        </button>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-4 gap-2 text-center">
          <Stat label="Trade" value={String(stats.closed)} />
          <Stat
            label="Winrate"
            value={stats.closed ? `${stats.winrate.toFixed(0)}%` : '—'}
          />
          <Stat
            label="Total R"
            value={`${stats.totalR >= 0 ? '+' : ''}${stats.totalR.toFixed(2)}R`}
            tone={stats.totalR >= 0 ? 'good' : 'bad'}
          />
          <Stat label="Jalan" value={`${stats.running}/${stats.waiting}`} />
        </div>

        {sorted.length === 0 ? (
          <p className="py-8 text-center text-xs text-muted-foreground">
            Belum ada sinyal tersimulasi. Sinyal baru otomatis masuk simulasi dan ter-fill saat
            harga menyentuh zona entry.
          </p>
        ) : (
          <div className={columns ? "grid items-start gap-2 md:grid-cols-2" : "space-y-2"}>
            {sorted.map((t) => {
              const price = marks[t.symbol] ?? t.lastPrice
              const dir = t.side === 'LONG' ? 1 : -1
              const risk = Math.abs(t.entry - t.stopLoss)
              const floatingR =
                price !== undefined && t.filledAt && !t.closedAt
                  ? (dir * (price - t.entry)) / risk
                  : undefined
              const floatingPct =
                price !== undefined && t.filledAt && !t.closedAt
                  ? ((dir * (price - t.entry)) / t.entry) * 100
                  : undefined
              const shownR = t.resultR ?? floatingR
              return (
                <div key={t.id} className="rounded-lg border bg-muted/20 px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold">
                      {t.symbol}{' '}
                      <span className={t.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'}>
                        {t.side}
                      </span>{' '}
                      <span className="text-muted-foreground">{t.grade}</span>
                    </span>
                    <span
                      className={cn(
                        'font-mono text-xs font-black',
                        shownR === undefined
                          ? 'text-muted-foreground'
                          : shownR >= 0
                            ? 'text-emerald-400'
                            : 'text-rose-400'
                      )}
                    >
                      {shownR === undefined
                        ? '—'
                        : `${shownR >= 0 ? '+' : ''}${shownR.toFixed(2)}R`}
                      {floatingPct !== undefined &&
                        ` · ${floatingPct >= 0 ? '+' : ''}${floatingPct.toFixed(2)}%`}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                    <span>{STATUS_LABEL[t.status]}</span>
                    <span>
                      entry {fmtPrice(t.entry)} · SL {fmtPrice(t.effectiveStop)} · TP{' '}
                      {fmtPrice(t.takeProfit)}
                    </span>
                    {price !== undefined && <span>live {fmtPrice(price)}</span>}
                  </div>
                </div>
              )
            })}
          </div>
        )}
        <p className="text-[10px] leading-relaxed text-muted-foreground">
          Paper trading dari harga mark realtime. Fill saat harga menyentuh zona, SL digeser ke
          breakeven di +1,5R dan +0,5R di +2R. Tersimpan di browser ini.
        </p>
      </CardContent>
    </Card>
  )
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'good' | 'bad' }) {
  return (
    <div className="rounded-lg border bg-muted/20 px-1 py-2">
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div
        className={cn(
          'mt-0.5 font-mono text-sm font-black',
          tone === 'good' && 'text-emerald-400',
          tone === 'bad' && 'text-rose-400'
        )}
      >
        {value}
      </div>
    </div>
  )
}
