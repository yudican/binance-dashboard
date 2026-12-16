'use client'

import { useMemo, useState } from 'react'
import { X } from 'lucide-react'
import { binanceFetch } from '@/lib/binance'
import { buildOrderPlan, type NexetroSignal } from '@/lib/nexetro'
import { fmtPrice } from './NexetroSignalCard'

/**
 * One-click placement: confirm risk, then isolated margin + leverage <= 3x,
 * limit order at the zone entry, and SL/TP conditional close orders via the
 * existing signed proxy. Binance errors are shown verbatim.
 */
export default function PlaceOrderModal({
  signal,
  creds,
  onClose,
}: {
  signal: NexetroSignal
  creds: { apiKey: string; apiSecret: string }
  onClose: () => void
}) {
  const [risk, setRisk] = useState('25')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const plan = useMemo(() => {
    try {
      return { plan: buildOrderPlan(signal, parseFloat(risk) || 0, 3), error: null as string | null }
    } catch (e: any) {
      return { plan: null, error: e?.message || 'Plan tidak valid' }
    }
  }, [signal, risk])

  async function place() {
    if (!plan.plan) return
    const p = plan.plan
    setBusy(true)
    setError(null)
    setResult(null)
    const call = (path: string, params: Record<string, string | number>) =>
      binanceFetch(path, params, creds.apiKey, creds.apiSecret, { method: 'POST' })
    try {
      // Isolated margin; -4046 "No need to change margin type" is fine.
      await call('/fapi/v1/marginType', { symbol: p.symbol, marginType: 'ISOLATED' }).catch(
        (e) => {
          if (!/no need to change/i.test(e?.message || '')) throw e
        }
      )
      await call('/fapi/v1/leverage', { symbol: p.symbol, leverage: p.leverage })
      const order: any = await call('/fapi/v1/order', {
        symbol: p.symbol,
        side: p.side,
        type: 'LIMIT',
        timeInForce: 'GTC',
        quantity: p.quantity,
        price: p.entryPrice,
      })
      const closeSide = p.side === 'BUY' ? 'SELL' : 'BUY'
      const sl: any = await call('/fapi/v1/order', {
        symbol: p.symbol,
        side: closeSide,
        type: 'STOP_MARKET',
        stopPrice: p.stopLoss,
        closePosition: 'true',
        workingType: 'MARK_PRICE',
      })
      const tp: any = await call('/fapi/v1/order', {
        symbol: p.symbol,
        side: closeSide,
        type: 'TAKE_PROFIT_MARKET',
        stopPrice: p.takeProfit,
        closePosition: 'true',
        workingType: 'MARK_PRICE',
      })
      setResult(
        `Terpasang: limit ${p.side} ${p.quantity} ${p.symbol} @ ${p.entryPrice} ` +
          `(orderId ${order.orderId}), SL ${p.stopLoss} (orderId ${sl.orderId}), ` +
          `TP ${p.takeProfit} (orderId ${tp.orderId}).`
      )
    } catch (e: any) {
      setError(e?.message || 'Binance menolak order')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-3" onClick={onClose}>
      <div
        className="w-full max-w-md rounded-2xl border bg-card p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between">
          <div>
            <h2 className="font-mono text-base font-bold">
              {signal.symbol} {signal.side}
            </h2>
            <p className="text-xs text-muted-foreground">
              Limit di zona pullback · isolated · leverage maks 3x
            </p>
          </div>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2 text-center text-xs">
          <div className="rounded-lg border bg-muted/20 p-2">
            <div className="text-muted-foreground">Entry</div>
            <div className="font-mono font-bold">{fmtPrice(signal.entry)}</div>
          </div>
          <div className="rounded-lg border bg-muted/20 p-2">
            <div className="text-muted-foreground">SL</div>
            <div className="font-mono font-bold text-rose-400">{fmtPrice(signal.stopLoss)}</div>
          </div>
          <div className="rounded-lg border bg-muted/20 p-2">
            <div className="text-muted-foreground">TP · RR {signal.rr.toFixed(2)}</div>
            <div className="font-mono font-bold text-emerald-400">
              {fmtPrice(signal.takeProfit)}
            </div>
          </div>
        </div>

        <label className="mt-4 block text-xs text-muted-foreground">
          Risiko per trade (USDT)
          <input
            type="number"
            min="1"
            step="1"
            value={risk}
            onChange={(e) => setRisk(e.target.value)}
            className="mt-1 h-10 w-full rounded-lg border bg-muted/20 px-3 font-mono text-sm text-foreground outline-none focus:border-primary/60"
          />
        </label>

        {plan.plan ? (
          <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
            Qty <span className="font-mono text-foreground">{plan.plan.quantity}</span> · notional
            ≈ <span className="font-mono text-foreground">${plan.plan.notional.toFixed(2)}</span>{' '}
            · risiko terealisasi ≈{' '}
            <span className="font-mono text-foreground">${plan.plan.riskUsdt.toFixed(2)}</span> ·
            margin isolated {plan.plan.leverage}x
          </p>
        ) : (
          <p className="mt-3 text-xs text-rose-300">{plan.error}</p>
        )}

        {result && (
          <p className="mt-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-300">
            {result}
          </p>
        )}
        {error && (
          <p className="mt-3 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
            {error}
          </p>
        )}

        <button
          disabled={busy || !plan.plan || Boolean(result)}
          onClick={place}
          className="mt-4 h-11 w-full rounded-lg bg-primary text-sm font-bold text-primary-foreground transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy ? 'Memasang…' : result ? 'Sudah terpasang' : 'Pasang limit + SL/TP sekarang'}
        </button>
      </div>
    </div>
  )
}
