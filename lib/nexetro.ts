/**
 * Nexetro-style signal engine (pure logic, no I/O).
 *
 * Codifies the setup rules proven in the Nexetro challenge:
 * - 4h trend from EMA 9/50/200 + swing structure; LONG only in an uptrend,
 *   SHORT only in a downtrend. Counter-trend ideas are never emitted.
 * - Entry is a pullback into a zone near EMA9/EMA50, never chasing an
 *   extended price. Status: ready (price in zone), waiting (zone + distance),
 *   expired (price passed TP without fill, thesis broken, or age > 24h).
 * - Structural SL beyond the swing/invalidation zone, but never closer
 *   than 0.5xATR(4h) to entry (a swing hugging the entry would be noise
 *   and inflate RR absurdly; the SL is widened to that minimum and RR
 *   recomputed, dropping the signal if RR falls below 2). TP at the next
 *   structure level, RR >= 2 or it is not a signal.
 * - Safety filters: liquid pairs only (24h quote volume + open interest),
 *   tight spread, non-extreme funding, no double-digit 24h pump/dump.
 * - Management levels: floating >= +1.5R -> SL to breakeven,
 *   >= +2R -> SL to +0.5R. Used by the card UI and the live simulation.
 */

export interface Candle {
  openTime: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export interface PairMarket {
  symbol: string
  price: number
  /** 24h quote volume in USDT */
  quoteVolume: number
  /** 24h price change in percent */
  change24h: number
  /** last funding rate as a fraction (0.0001 = 0.01%) */
  fundingRate: number
  /** open interest in USDT, when known */
  openInterestUsd?: number
  /** best bid/ask spread in basis points, when known */
  spreadBps?: number
}

export type NexetroSide = 'LONG' | 'SHORT'
export type NexetroStatus = 'ready' | 'waiting' | 'expired'
export type NexetroGrade = 'A+' | 'A' | 'B'

export interface SymbolFilters {
  tickSize: number
  stepSize: number
  minQty: number
  minNotional: number
}

export interface NexetroSignal {
  id: string
  symbol: string
  side: NexetroSide
  status: NexetroStatus
  grade: NexetroGrade
  /** 0-100 quality score */
  score: number
  price: number
  entryZone: [number, number]
  /** limit entry price inside the zone */
  entry: number
  stopLoss: number
  takeProfit: number
  rr: number
  /** signed % distance from price to the nearest zone edge (0 when inside) */
  distanceToZonePct: number
  /** management levels */
  breakevenAt: number
  lockHalfRAt: number
  ema9: number
  ema50: number
  ema200: number
  quoteVolume: number
  change24h: number
  fundingRate: number
  openInterestUsd?: number
  reasons: string[]
  invalidation: string
  createdAt: number
  filters?: SymbolFilters
}

export const NEXETRO_FILTERS = {
  minQuoteVolume: 15_000_000,
  minOpenInterestUsd: 5_000_000,
  maxAbsChange24h: 12,
  maxAbsFunding: 0.001,
  maxSpreadBps: 8,
  minRR: 2,
  /** minimum entry->SL distance as a multiple of ATR(4h) */
  minSlAtrMultiple: 0.5,
  maxAgeMs: 24 * 60 * 60 * 1000,
} as const

export function ema(values: number[], period: number): number[] {
  if (!values.length) return []
  const k = 2 / (period + 1)
  const out: number[] = []
  let prev = values[0]
  for (let i = 0; i < values.length; i++) {
    prev = i === 0 ? values[0] : values[i] * k + prev * (1 - k)
    out.push(prev)
  }
  return out
}

export function atr(candles: Candle[], period = 14): number {
  if (candles.length < 2) return 0
  const trs: number[] = []
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i]
    const pc = candles[i - 1].close
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc)))
  }
  const slice = trs.slice(-period)
  return slice.reduce((a, b) => a + b, 0) / slice.length
}

export interface Swing {
  index: number
  price: number
  kind: 'high' | 'low'
}

/** Fractal swing highs/lows (2 bars each side by default). */
export function swings(candles: Candle[], wing = 2): Swing[] {
  const out: Swing[] = []
  for (let i = wing; i < candles.length - wing; i++) {
    const c = candles[i]
    let isHigh = true
    let isLow = true
    for (let j = 1; j <= wing; j++) {
      if (candles[i - j].high >= c.high || candles[i + j].high >= c.high) isHigh = false
      if (candles[i - j].low <= c.low || candles[i + j].low <= c.low) isLow = false
    }
    if (isHigh) out.push({ index: i, price: c.high, kind: 'high' })
    if (isLow) out.push({ index: i, price: c.low, kind: 'low' })
  }
  return out
}

export function passesSafetyFilters(m: PairMarket): string | null {
  const f = NEXETRO_FILTERS
  if (!(m.price > 0)) return 'harga tidak valid'
  if (m.quoteVolume < f.minQuoteVolume) return 'volume 24h di bawah ambang likuiditas'
  if (m.openInterestUsd !== undefined && m.openInterestUsd < f.minOpenInterestUsd)
    return 'open interest di bawah ambang'
  if (Math.abs(m.change24h) > f.maxAbsChange24h)
    return 'pergerakan 24h belasan persen tanpa pullback'
  if (Math.abs(m.fundingRate) > f.maxAbsFunding) return 'funding ekstrem'
  if (m.spreadBps !== undefined && m.spreadBps > f.maxSpreadBps) return 'spread lebar'
  return null
}

function fmtPct(n: number): string {
  return `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`
}

/**
 * Evaluate one pair. Returns a signal or null (no trend / RR < 2 / filtered).
 * `now` is injectable for tests.
 */
export function evaluatePair(
  market: PairMarket,
  candles: Candle[],
  now: number = Date.now(),
  filters?: SymbolFilters
): NexetroSignal | null {
  if (passesSafetyFilters(market)) return null
  if (candles.length < 210) return null

  const closes = candles.map((c) => c.close)
  const price = market.price
  const ema9 = ema(closes, 9).at(-1)!
  const ema50 = ema(closes, 50).at(-1)!
  const ema200 = ema(closes, 200).at(-1)!
  const a = atr(candles)
  if (!(a > 0)) return null

  const sw = swings(candles)
  const highs = sw.filter((s) => s.kind === 'high').slice(-4)
  const lows = sw.filter((s) => s.kind === 'low').slice(-4)
  const hh = highs.length >= 2 && highs.at(-1)!.price > highs.at(-2)!.price
  const hl = lows.length >= 2 && lows.at(-1)!.price > lows.at(-2)!.price
  const lh = highs.length >= 2 && highs.at(-1)!.price < highs.at(-2)!.price
  const ll = lows.length >= 2 && lows.at(-1)!.price < lows.at(-2)!.price

  const uptrend = price > ema50 && ema9 > ema50 && (hh || hl) && !ll
  const downtrend = price < ema50 && ema9 < ema50 && (lh || ll) && !hh
  if (!uptrend && !downtrend) return null
  const side: NexetroSide = uptrend ? 'LONG' : 'SHORT'
  const long = side === 'LONG'
  const dir = long ? 1 : -1

  // Pullback zone anchored on EMA9/EMA50 (the Nexetro entry area).
  const zoneTop = Math.max(ema9, ema50)
  const zoneLow = Math.min(ema9, ema50)
  // A zone thinner than 0.3 ATR is widened so the limit has room to fill.
  const zone: [number, number] =
    zoneTop - zoneLow < 0.3 * a
      ? long
        ? [zoneLow - 0.3 * a, zoneTop]
        : [zoneLow, zoneTop + 0.3 * a]
      : [zoneLow, zoneTop]

  const inZone = price >= zone[0] && price <= zone[1]
  const entry = Math.min(Math.max(price, zone[0]), zone[1])
  const distanceToZonePct = inZone
    ? 0
    : price > zone[1]
      ? ((price - zone[1]) / price) * 100
      : ((price - zone[0]) / price) * 100

  // Structural SL beyond the last swing, capped so risk stays sane.
  const lastSwing = long ? lows.at(-1)?.price : highs.at(-1)?.price
  let stopLoss = long ? zone[0] - 0.75 * a : zone[1] + 0.75 * a
  if (lastSwing !== undefined) {
    const swingSl = long ? lastSwing - 0.25 * a : lastSwing + 0.25 * a
    // Use the swing when it is on the correct side and within 3 ATR of entry.
    if (dir * (entry - swingSl) > 0 && Math.abs(entry - swingSl) <= 3 * a) stopLoss = swingSl
  }
  // Minimum breathing room: a structural SL closer than 0.5xATR(4h) sits
  // inside normal noise (e.g. CAPUSDT 16 Dec: SL 0.19% from entry, RR
  // 17.9). Widen it to the minimum on the invalidation side; RR below is
  // recomputed from the widened risk and the signal drops if RR < 2.
  const minRisk = NEXETRO_FILTERS.minSlAtrMultiple * a
  let slWidened = false
  if (Math.abs(entry - stopLoss) < minRisk) {
    stopLoss = entry - dir * minRisk
    slWidened = true
  }
  const risk = Math.abs(entry - stopLoss)
  if (!(risk > 0) || risk > 3.5 * a) return null

  // TP at the next structure level; extension target only at new extremes.
  const structureTp = long
    ? highs.map((s) => s.price).filter((p) => p > entry).sort((x, y) => x - y)[0]
    : lows.map((s) => s.price).filter((p) => p < entry).sort((x, y) => y - x)[0]
  let takeProfit: number
  let tpNote: string
  if (structureTp !== undefined) {
    takeProfit = structureTp
    tpNote = 'TP di struktur swing berikutnya'
  } else {
    takeProfit = entry + dir * 2.5 * risk
    tpNote = 'TP ekstensi 2,5R (harga di ekstrem struktur)'
  }
  const rr = Math.abs(takeProfit - entry) / risk
  if (rr < NEXETRO_FILTERS.minRR) return null

  // Status: ready in zone, waiting for pullback, expired when TP already
  // passed without fill or price broke the invalidation side.
  let status: NexetroStatus = inZone ? 'ready' : 'waiting'
  if (dir * (price - takeProfit) >= 0) status = 'expired'
  if (dir * (price - stopLoss) <= 0) status = 'expired'
  // Extended far beyond the zone on the trend side = chase, keep waiting
  // only while the pullback distance is still plausible (< 6%).
  if (status === 'waiting' && Math.abs(distanceToZonePct) > 6) return null

  const ema200Aligned = long ? ema50 > ema200 : ema50 < ema200
  const structureClear = long ? hh && hl : lh && ll
  let score = 0
  score += ema200Aligned ? 25 : 12
  score += structureClear ? 15 : 8
  score += Math.min(20, (rr / 3) * 20)
  score += inZone ? 20 : Math.max(0, 20 - Math.abs(distanceToZonePct) * 4)
  score += Math.min(20, Math.log10(Math.max(1, market.quoteVolume / 1e6)) * 8)
  score = Math.round(Math.min(100, score))
  const grade: NexetroGrade = score >= 80 ? 'A+' : score >= 65 ? 'A' : 'B'

  const reasons = [
    `Tren 4h ${long ? 'naik' : 'turun'}: harga ${long ? 'di atas' : 'di bawah'} EMA50, EMA9 ${long ? '>' : '<'} EMA50${ema200Aligned ? `, EMA50 ${long ? '>' : '<'} EMA200` : ''}`,
    `Struktur swing ${long ? (hh && hl ? 'higher high + higher low' : 'higher low') : lh && ll ? 'lower high + lower low' : 'lower high'}`,
    inZone
      ? 'Harga sudah di zona pullback EMA9/EMA50'
      : `Menunggu pullback ke zona (${fmtPct(distanceToZonePct)} dari harga)`,
    tpNote,
    ...(slWidened
      ? ['SL struktural terlalu dekat entry, dilebarkan ke minimum 0,5×ATR(4h)']
      : []),
    `Volume 24h $${(market.quoteVolume / 1e6).toFixed(0)}jt · funding ${fmtPct(market.fundingRate * 100)}`,
  ]

  return {
    id: `${market.symbol.toLowerCase()}-${side.toLowerCase()}`,
    symbol: market.symbol,
    side,
    status,
    grade,
    score,
    price,
    entryZone: zone,
    entry,
    stopLoss,
    takeProfit,
    rr,
    distanceToZonePct,
    breakevenAt: entry + dir * 1.5 * risk,
    lockHalfRAt: entry + dir * 2 * risk,
    ema9,
    ema50,
    ema200,
    quoteVolume: market.quoteVolume,
    change24h: market.change24h,
    fundingRate: market.fundingRate,
    openInterestUsd: market.openInterestUsd,
    reasons,
    invalidation: `Close 4h ${long ? 'di bawah' : 'di atas'} SL ${stopLoss.toPrecision(6)} membatalkan tesis`,
    createdAt: now,
    filters,
  }
}

/** Refresh a signal's status against a fresh price and clock. */
export function refreshStatus(s: NexetroSignal, price: number, now: number): NexetroStatus {
  if (now - s.createdAt > NEXETRO_FILTERS.maxAgeMs) return 'expired'
  const dir = s.side === 'LONG' ? 1 : -1
  if (dir * (price - s.takeProfit) >= 0) return 'expired'
  if (dir * (price - s.stopLoss) <= 0) return 'expired'
  return price >= s.entryZone[0] && price <= s.entryZone[1] ? 'ready' : 'waiting'
}

/* ------------------------------------------------------------------ */
/* Live paper simulation                                               */
/* ------------------------------------------------------------------ */

export type SimStatus =
  | 'waiting-fill'
  | 'running'
  | 'be-locked'
  | 'half-r-locked'
  | 'tp'
  | 'sl'
  | 'breakeven'
  | 'expired'

export interface SimTrade {
  id: string
  symbol: string
  side: NexetroSide
  entryZone: [number, number]
  entry: number
  stopLoss: number
  takeProfit: number
  rr: number
  grade: NexetroGrade
  createdAt: number
  status: SimStatus
  filledAt?: number
  closedAt?: number
  /** effective stop after management moves */
  effectiveStop: number
  /** best floating R reached */
  maxR: number
  /** realized R once closed */
  resultR?: number
  lastPrice?: number
}

export function simFromSignal(s: NexetroSignal): SimTrade {
  return {
    id: `${s.id}-${s.createdAt}`,
    symbol: s.symbol,
    side: s.side,
    entryZone: s.entryZone,
    entry: s.entry,
    stopLoss: s.stopLoss,
    takeProfit: s.takeProfit,
    rr: s.rr,
    grade: s.grade,
    createdAt: s.createdAt,
    status: 'waiting-fill',
    effectiveStop: s.stopLoss,
    maxR: 0,
  }
}

const SIM_TERMINAL: SimStatus[] = ['tp', 'sl', 'breakeven', 'expired']

/** A paper trade still occupies its pair+side slot until it closes/expires. */
export function isSimActive(t: SimTrade): boolean {
  return !t.closedAt && !SIM_TERMINAL.includes(t.status)
}

function simKey(symbol: string, side: NexetroSide): string {
  return `${symbol}:${side}`
}

/**
 * Seed fresh signals into the paper simulation: at most ONE active trade per
 * pair+side. A re-scan/re-push of the same setup (entry shifted slightly,
 * new createdAt) must not duplicate the trade:
 * - active trade still waiting-fill -> its levels refresh to the newest
 *   signal (original createdAt kept, so the 24h expiry still applies);
 * - active trade already filled/running -> the signal is ignored until
 *   that trade closes (TP/SL/breakeven/expired);
 * - no active trade -> seed, unless this exact signal (same id+createdAt)
 *   was already seeded and closed, so a refresh cannot resurrect it.
 * A genuinely new signal after the previous trade finished seeds normally.
 */
export function seedSimTrades(prev: SimTrade[], signals: NexetroSignal[]): SimTrade[] {
  let next = prev
  const fresh: SimTrade[] = []
  for (const s of signals) {
    const candidate = simFromSignal(s)
    const pool = [...fresh, ...next]
    const active = pool.find((t) => isSimActive(t) && simKey(t.symbol, t.side) === simKey(s.symbol, s.side))
    if (active) {
      if (active.status === 'waiting-fill') {
        const refreshed: SimTrade = {
          ...active,
          entryZone: s.entryZone,
          entry: s.entry,
          stopLoss: s.stopLoss,
          takeProfit: s.takeProfit,
          rr: s.rr,
          grade: s.grade,
          effectiveStop: s.stopLoss,
        }
        if (fresh.includes(active)) fresh[fresh.indexOf(active)] = refreshed
        else next = next.map((t) => (t === active ? refreshed : t))
      }
      continue
    }
    if (pool.some((t) => t.id === candidate.id)) continue
    fresh.push(candidate)
  }
  return fresh.length ? [...fresh, ...next] : next
}

/**
 * Migration for stored simulations that already contain duplicates (seeded
 * before the one-active-trade-per-pair+side rule): keep a single active
 * trade per pair+side — the earliest filled one when any is running,
 * otherwise the newest waiting-fill — and drop the other active duplicates.
 * Closed trades are history and are never removed.
 */
export function dedupeSimTrades(trades: SimTrade[]): SimTrade[] {
  const activeByKey = new Map<string, SimTrade[]>()
  for (const t of trades) {
    if (!isSimActive(t)) continue
    const key = simKey(t.symbol, t.side)
    activeByKey.set(key, [...(activeByKey.get(key) ?? []), t])
  }
  const keep = new Set<SimTrade>()
  for (const group of activeByKey.values()) {
    const filled = group.filter((t) => t.status !== 'waiting-fill' || t.filledAt)
    const winner = filled.length
      ? filled.reduce((a, b) => ((b.filledAt ?? b.createdAt) < (a.filledAt ?? a.createdAt) ? b : a))
      : group.reduce((a, b) => (b.createdAt > a.createdAt ? b : a))
    keep.add(winner)
  }
  return trades.filter((t) => !isSimActive(t) || keep.has(t))
}

/**
 * Advance a simulated trade with a fresh mark price. Fill when price touches
 * the entry zone; then TP/SL and the +1.5R breakeven / +2R +0.5R management
 * rules apply exactly like the Nexetro playbook.
 */
export function advanceSim(t: SimTrade, price: number, now: number): SimTrade {
  if (SIM_TERMINAL.includes(t.status) || !(price > 0)) return t
  const dir = t.side === 'LONG' ? 1 : -1
  const risk = Math.abs(t.entry - t.stopLoss)
  const next: SimTrade = { ...t, lastPrice: price }

  if (t.status === 'waiting-fill') {
    if (now - t.createdAt > NEXETRO_FILTERS.maxAgeMs) {
      return { ...next, status: 'expired', closedAt: now, resultR: 0 }
    }
    // Price ran to TP (or through SL) without touching the zone: expired.
    const touchedZone = price >= t.entryZone[0] && price <= t.entryZone[1]
    const crossedZone = dir > 0 ? price < t.entryZone[0] : price > t.entryZone[1]
    if (!touchedZone && !crossedZone) {
      if (dir * (price - t.takeProfit) >= 0)
        return { ...next, status: 'expired', closedAt: now, resultR: 0 }
      return next
    }
    next.status = 'running'
    next.filledAt = now
  }

  const rNow = (dir * (price - t.entry)) / risk
  next.maxR = Math.max(t.maxR, rNow)

  // Management moves first (based on best R), then exit checks.
  if (next.maxR >= 2) {
    next.effectiveStop = t.entry + dir * 0.5 * risk
    if (next.status === 'running' || next.status === 'be-locked') next.status = 'half-r-locked'
  } else if (next.maxR >= 1.5) {
    next.effectiveStop = t.entry
    if (next.status === 'running') next.status = 'be-locked'
  }

  if (dir * (price - t.takeProfit) >= 0) {
    return { ...next, status: 'tp', closedAt: now, resultR: t.rr }
  }
  if (dir * (price - next.effectiveStop) <= 0) {
    const locked = next.effectiveStop !== t.stopLoss
    const resultR = (dir * (next.effectiveStop - t.entry)) / risk
    return {
      ...next,
      status: locked ? 'breakeven' : 'sl',
      closedAt: now,
      resultR,
    }
  }
  return next
}

export interface SimStats {
  total: number
  closed: number
  wins: number
  losses: number
  winrate: number
  totalR: number
  running: number
  waiting: number
}

export function simStats(trades: SimTrade[]): SimStats {
  const closed = trades.filter((t) => ['tp', 'sl', 'breakeven'].includes(t.status))
  const wins = closed.filter((t) => (t.resultR ?? 0) > 0).length
  const losses = closed.filter((t) => (t.resultR ?? 0) < 0).length
  return {
    total: trades.length,
    closed: closed.length,
    wins,
    losses,
    winrate: closed.length ? (wins / closed.length) * 100 : 0,
    totalR: closed.reduce((a, t) => a + (t.resultR ?? 0), 0),
    running: trades.filter((t) => ['running', 'be-locked', 'half-r-locked'].includes(t.status))
      .length,
    waiting: trades.filter((t) => t.status === 'waiting-fill').length,
  }
}

/* ------------------------------------------------------------------ */
/* One-click order payload (validated, never sent by tests)            */
/* ------------------------------------------------------------------ */

export interface OrderPlan {
  symbol: string
  side: 'BUY' | 'SELL'
  entryPrice: number
  stopLoss: number
  takeProfit: number
  quantity: number
  notional: number
  riskUsdt: number
  leverage: number
  marginType: 'ISOLATED'
}

function roundToStep(value: number, step: number): number {
  if (!(step > 0)) return value
  const decimals = Math.max(0, Math.ceil(-Math.log10(step)))
  return Number((Math.floor(value / step) * step).toFixed(decimals))
}

function roundToTick(value: number, tick: number): number {
  if (!(tick > 0)) return value
  const decimals = Math.max(0, Math.ceil(-Math.log10(tick)))
  return Number((Math.round(value / tick) * tick).toFixed(decimals))
}

/**
 * Build a validated limit-order plan: qty from risk distance, leverage
 * capped at 3x isolated, prices/qty rounded to the symbol filters.
 * Throws with a human-readable reason when the plan is not placeable.
 */
export function buildOrderPlan(
  s: NexetroSignal,
  riskUsdt: number,
  leverage = 3
): OrderPlan {
  if (s.status === 'expired') throw new Error('Sinyal sudah kedaluwarsa')
  if (!(riskUsdt > 0)) throw new Error('Risiko USDT harus lebih dari 0')
  const lev = Math.min(3, Math.max(1, Math.floor(leverage)))
  const f = s.filters
  const entryPrice = f ? roundToTick(s.entry, f.tickSize) : s.entry
  const stopLoss = f ? roundToTick(s.stopLoss, f.tickSize) : s.stopLoss
  const takeProfit = f ? roundToTick(s.takeProfit, f.tickSize) : s.takeProfit
  const dist = Math.abs(entryPrice - stopLoss)
  if (!(dist > 0)) throw new Error('Jarak entry ke SL tidak valid')
  let quantity = riskUsdt / dist
  if (f) quantity = roundToStep(quantity, f.stepSize)
  if (!(quantity > 0)) throw new Error('Qty hasil hitung risiko terlalu kecil untuk step size pair ini')
  if (f && quantity < f.minQty)
    throw new Error(`Qty ${quantity} di bawah minQty ${f.minQty} pair ini`)
  const notional = quantity * entryPrice
  if (f && notional < f.minNotional)
    throw new Error(
      `Notional $${notional.toFixed(2)} di bawah minimum $${f.minNotional} pair ini, naikkan risiko`
    )
  return {
    symbol: s.symbol,
    side: s.side === 'LONG' ? 'BUY' : 'SELL',
    entryPrice,
    stopLoss,
    takeProfit,
    quantity,
    notional,
    riskUsdt: quantity * dist,
    leverage: lev,
    marginType: 'ISOLATED',
  }
}
