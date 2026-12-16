'use client'

import { useEffect, useState } from 'react'
import { normalizePair } from '@/lib/signals'

export interface LiveMarks {
  marks: Record<string, number>
  /** epoch ms of the most recent tick received */
  lastTickAt: number | null
  connected: boolean
}

/**
 * Live `symbol -> markPrice` map with connection state. Subscribes to the
 * server-side SSE proxy (/api/marks), which holds the upstream Binance
 * WebSocket (Bybit fallback) — the browser never connects to Binance
 * directly. EventSource reconnects automatically; `connected`/`lastTickAt`
 * let the UI show an honest live/stale indicator.
 */
export function useLiveMarks(pairs: string[]): LiveMarks {
  const [marks, setMarks] = useState<Record<string, number>>({})
  const [lastTickAt, setLastTickAt] = useState<number | null>(null)
  const [connected, setConnected] = useState(false)

  const key = Array.from(new Set(pairs.map(normalizePair).filter(Boolean)))
    .sort()
    .join(',')

  useEffect(() => {
    if (!key) {
      setMarks({})
      setConnected(false)
      return
    }

    const es = new EventSource(`/api/marks?symbols=${encodeURIComponent(key)}`)
    es.onopen = () => setConnected(true)
    es.onerror = () => setConnected(false)
    es.onmessage = (ev) => {
      try {
        const d = JSON.parse(ev.data)
        if (d?.s && typeof d.p === 'number' && isFinite(d.p)) {
          setMarks((prev) => ({ ...prev, [d.s]: d.p }))
          setLastTickAt(Date.now())
          setConnected(true)
        }
      } catch {
        /* ignore */
      }
    }

    return () => es.close()
  }, [key])

  return { marks, lastTickAt, connected }
}

/** Back-compat wrapper returning only the price map. */
export function useMarkPrices(pairs: string[]): Record<string, number> {
  return useLiveMarks(pairs).marks
}
