'use client'

import { useEffect, useMemo, useState } from 'react'
import AppHeader from './AppHeader'
import SimulationPanel from './SimulationPanel'
import { useSimulation } from '@/hooks/useSimulation'
import type { NexetroSignal } from '@/lib/nexetro'

/**
 * Dedicated live-simulation page. Reads the same localStorage paper trades
 * as the signals board (key nexetro-sim-v1), seeds any newly pushed signals,
 * and advances open trades on realtime marks.
 */
export default function SimulationPage() {
  const [signals, setSignals] = useState<NexetroSignal[]>([])
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    let cancelled = false
    fetch('/api/signals', { cache: 'no-store' })
      .then((r) => r.json())
      .then((json) => {
        if (!cancelled && json.nexetro?.signals?.length) setSignals(json.nexetro.signals)
      })
      .catch(() => {
        /* stored trades still render without fresh signals */
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  const stableSignals = useMemo(() => signals, [signals])
  const { sim, setSim, marks, lastTickAt, connected } = useSimulation(stableSignals)
  const stale = !connected || !lastTickAt || now - lastTickAt > 10_000

  return (
    <main className="relative z-10 mx-auto min-h-screen max-w-[1200px] space-y-4 px-3 py-6 sm:px-4 sm:py-8 lg:px-6">
      <AppHeader active="simulasi" stale={stale} lastTickAt={lastTickAt} />
      <div>
        <h2 className="text-lg font-bold tracking-wide">Simulasi Live</h2>
        <p className="text-xs text-muted-foreground">
          Paper trading semua sinyal Nexetro dari harga mark realtime. Fill saat harga menyentuh
          zona entry, SL digeser ke breakeven di +1,5R dan +0,5R di +2R. Tersimpan di browser
          ini, tanpa perlu login.
        </p>
      </div>
      <SimulationPanel
        trades={sim}
        marks={marks}
        onReset={() => setSim([])}
        limit={200}
        columns
      />
    </main>
  )
}
