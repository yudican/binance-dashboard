'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  advanceSim,
  dedupeSimTrades,
  seedSimTrades,
  type NexetroSignal,
  type SimTrade,
} from '@/lib/nexetro'
import { useLiveMarks } from './useMarkPrices'

export const SIM_KEY = 'nexetro-sim-v1'

/**
 * Paper-simulation state shared by the signals board and the /simulasi page.
 * Persisted in localStorage under the same key as before, so existing
 * simulated trades survive moving between pages. Stored duplicates from
 * before the one-active-trade-per-pair+side rule are deduped on load, new
 * signals seed through seedSimTrades (refresh/re-scan never duplicates a
 * pair+side), and open trades advance on realtime marks with the Nexetro
 * management rules.
 */
export function useSimulation(signals: NexetroSignal[]) {
  const [sim, setSim] = useState<SimTrade[]>([])
  const [hydrated, setHydrated] = useState(false)

  useEffect(() => {
    try {
      const raw = localStorage.getItem(SIM_KEY)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed)) setSim(dedupeSimTrades(parsed))
      }
    } catch {
      /* ignore */
    }
    setHydrated(true)
  }, [])

  useEffect(() => {
    if (!signals.length || !hydrated) return
    setSim((prev) => seedSimTrades(prev, signals).slice(0, 200))
  }, [signals, hydrated])

  const symbols = useMemo(() => {
    const set = new Set<string>()
    signals.forEach((s) => set.add(s.symbol))
    sim.forEach((t) => {
      if (!t.closedAt) set.add(t.symbol)
    })
    return Array.from(set)
  }, [signals, sim])

  const { marks, lastTickAt, connected } = useLiveMarks(symbols)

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
    if (hydrated) {
      try {
        localStorage.setItem(SIM_KEY, JSON.stringify(sim))
      } catch {
        /* ignore */
      }
    }
  }, [sim, hydrated])

  return { sim, setSim, marks, lastTickAt, connected }
}
