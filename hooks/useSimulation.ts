'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { advanceSim, simFromSignal, type NexetroSignal, type SimTrade } from '@/lib/nexetro'
import { useLiveMarks } from './useMarkPrices'

export const SIM_KEY = 'nexetro-sim-v1'

/**
 * Paper-simulation state shared by the signals board and the /simulasi page.
 * Persisted in localStorage under the same key as before, so existing
 * simulated trades survive moving between pages. New signals are seeded in,
 * open trades advance on realtime marks with the Nexetro management rules.
 */
export function useSimulation(signals: NexetroSignal[]) {
  const [sim, setSim] = useState<SimTrade[]>([])
  const loaded = useRef(false)

  useEffect(() => {
    try {
      const raw = localStorage.getItem(SIM_KEY)
      if (raw) setSim(JSON.parse(raw))
    } catch {
      /* ignore */
    }
    loaded.current = true
  }, [])

  useEffect(() => {
    if (!signals.length || !loaded.current) return
    setSim((prev) => {
      const known = new Set(prev.map((t) => t.id))
      const fresh = signals.map(simFromSignal).filter((t) => !known.has(t.id))
      return fresh.length ? [...fresh, ...prev].slice(0, 200) : prev
    })
  }, [signals])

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
    if (loaded.current) {
      try {
        localStorage.setItem(SIM_KEY, JSON.stringify(sim))
      } catch {
        /* ignore */
      }
    }
  }, [sim])

  return { sim, setSim, marks, lastTickAt, connected }
}
