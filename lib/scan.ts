import {
  evaluatePair,
  NEXETRO_FILTERS,
  type Candle,
  type NexetroSignal,
  type PairMarket,
  type SymbolFilters,
} from './nexetro'

/**
 * Server-side scan of USDT-M perpetuals (public data only).
 * Primary source: Binance fapi (exchangeInfo + 24h tickers + premiumIndex +
 * bookTicker in bulk, shortlist liquid pairs, then 4h klines + open interest
 * for the shortlist only). Binance geo-blocks some regions (HTTP 451); when
 * unreachable the scan falls back to OKX USDT swaps mapped to Binance
 * symbols, and the source is labelled honestly in the result/UI. Order
 * placement always targets Binance.
 * Result cached ~5 minutes; stale cache served on error.
 * Base URL overridable via BINANCE_FAPI_BASE.
 */

const BASE = process.env.BINANCE_FAPI_BASE || 'https://fapi.binance.com'
const OKX_BASE = process.env.OKX_API_BASE || 'https://www.okx.com'
const CACHE_MS = 5 * 60 * 1000
const SHORTLIST = 60
const CONCURRENCY = 8

export interface ScanResult {
  scannedAt: number
  universe: number
  shortlisted: number
  signals: NexetroSignal[]
  source: 'binance' | 'okx-fallback'
  stale?: boolean
  error?: string
}

let cache: { at: number; result: ScanResult } | null = null
let inflight: Promise<ScanResult> | null = null

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, {
    cache: 'no-store',
    headers: { 'User-Agent': 'binance-dashboard/nexetro-scan' },
  })
  const text = await res.text()
  let data: any
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = null
  }
  if (!res.ok) {
    const msg = data?.msg || `HTTP ${res.status}`
    throw new Error(
      res.status === 451
        ? `Binance memblokir akses dari lokasi server ini (HTTP 451): ${msg}`
        : msg
    )
  }
  return data as T
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let i = 0
  async function worker() {
    while (i < items.length) {
      const idx = i++
      out[idx] = await fn(items[idx])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

function shortlistMarkets(markets: PairMarket[]): PairMarket[] {
  return markets
    .filter(
      (m) =>
        m.quoteVolume >= NEXETRO_FILTERS.minQuoteVolume &&
        Math.abs(m.change24h) <= NEXETRO_FILTERS.maxAbsChange24h &&
        Math.abs(m.fundingRate) <= NEXETRO_FILTERS.maxAbsFunding &&
        (m.spreadBps === undefined || m.spreadBps <= NEXETRO_FILTERS.maxSpreadBps)
    )
    .sort((a, b) => b.quoteVolume - a.quoteVolume)
    .slice(0, SHORTLIST)
}

function finish(
  now: number,
  universe: number,
  shortlisted: number,
  evaluated: (NexetroSignal | null)[],
  source: ScanResult['source']
): ScanResult {
  const signals = evaluated
    .filter((s): s is NexetroSignal => s !== null && s.status !== 'expired')
    .sort((a, b) => b.score - a.score)
  return { scannedAt: now, universe, shortlisted, signals, source }
}

/* ---------------- Binance primary ---------------- */

interface ExchangeSymbol {
  symbol: string
  status: string
  contractType: string
  quoteAsset: string
  filters: { filterType: string; [k: string]: string }[]
}

function parseFilters(sym: ExchangeSymbol): SymbolFilters {
  const get = (type: string, key: string) =>
    parseFloat(sym.filters.find((f) => f.filterType === type)?.[key] ?? '0')
  return {
    tickSize: get('PRICE_FILTER', 'tickSize'),
    stepSize: get('LOT_SIZE', 'stepSize'),
    minQty: get('LOT_SIZE', 'minQty'),
    minNotional: get('MIN_NOTIONAL', 'notional'),
  }
}

async function scanBinance(now: number): Promise<ScanResult> {
  const [exchangeInfo, tickers, premium, book] = await Promise.all([
    getJson<{ symbols: ExchangeSymbol[] }>(`${BASE}/fapi/v1/exchangeInfo`),
    getJson<any[]>(`${BASE}/fapi/v1/ticker/24hr`),
    getJson<any[]>(`${BASE}/fapi/v1/premiumIndex`),
    getJson<any[]>(`${BASE}/fapi/v1/ticker/bookTicker`),
  ])

  const perps = exchangeInfo.symbols.filter(
    (s) => s.status === 'TRADING' && s.contractType === 'PERPETUAL' && s.quoteAsset === 'USDT'
  )
  const filtersBySymbol = new Map(perps.map((s) => [s.symbol, parseFilters(s)]))
  const tickerBySymbol = new Map(tickers.map((t) => [t.symbol, t]))
  const fundingBySymbol = new Map(premium.map((p) => [p.symbol, parseFloat(p.lastFundingRate)]))
  const spreadBySymbol = new Map(
    book.map((b) => {
      const bid = parseFloat(b.bidPrice)
      const ask = parseFloat(b.askPrice)
      const mid = (bid + ask) / 2
      return [b.symbol, mid > 0 ? ((ask - bid) / mid) * 10_000 : undefined]
    })
  )

  const markets: PairMarket[] = perps
    .map((s) => {
      const t = tickerBySymbol.get(s.symbol)
      if (!t) return null
      return {
        symbol: s.symbol,
        price: parseFloat(t.lastPrice),
        quoteVolume: parseFloat(t.quoteVolume),
        change24h: parseFloat(t.priceChangePercent),
        fundingRate: fundingBySymbol.get(s.symbol) ?? 0,
        spreadBps: spreadBySymbol.get(s.symbol),
      } as PairMarket
    })
    .filter((m): m is PairMarket => m !== null)

  const shortlist = shortlistMarkets(markets)

  const evaluated = await mapLimit(shortlist, CONCURRENCY, async (m) => {
    try {
      const [klines, oi] = await Promise.all([
        getJson<any[]>(`${BASE}/fapi/v1/klines?symbol=${m.symbol}&interval=4h&limit=260`),
        getJson<{ openInterest: string }>(`${BASE}/fapi/v1/openInterest?symbol=${m.symbol}`).catch(
          () => null
        ),
      ])
      const candles: Candle[] = klines.map((k) => ({
        openTime: k[0],
        open: parseFloat(k[1]),
        high: parseFloat(k[2]),
        low: parseFloat(k[3]),
        close: parseFloat(k[4]),
        volume: parseFloat(k[5]),
      }))
      const market: PairMarket = {
        ...m,
        openInterestUsd: oi ? parseFloat(oi.openInterest) * m.price : undefined,
      }
      return evaluatePair(market, candles, now, filtersBySymbol.get(m.symbol))
    } catch {
      return null
    }
  })

  return finish(now, perps.length, shortlist.length, evaluated, 'binance')
}

/* ---------------- OKX fallback (geo-blocked Binance) ---------------- */

async function scanOkx(now: number): Promise<ScanResult> {
  const [instruments, tickers] = await Promise.all([
    getJson<{ data: any[] }>(`${OKX_BASE}/api/v5/public/instruments?instType=SWAP`),
    getJson<{ data: any[] }>(`${OKX_BASE}/api/v5/market/tickers?instType=SWAP`),
  ])
  const usdtSwaps = instruments.data.filter(
    (i) => i.settleCcy === 'USDT' && i.state === 'live' && /-USDT-SWAP$/.test(i.instId)
  )
  const instById = new Map(usdtSwaps.map((i) => [i.instId, i]))
  const tickerById = new Map(tickers.data.map((t) => [t.instId, t]))

  const markets = usdtSwaps
    .map((i): (PairMarket & { instId: string }) | null => {
      const t = tickerById.get(i.instId)
      if (!t) return null
      const price = parseFloat(t.last)
      const open24h = parseFloat(t.open24h)
      const bid = parseFloat(t.bidPx)
      const ask = parseFloat(t.askPx)
      const mid = (bid + ask) / 2
      return {
        instId: i.instId,
        symbol: i.instId.replace('-USDT-SWAP', 'USDT').replace('-', ''),
        price,
        // OKX volCcy24h is in base currency for swaps; convert to USDT.
        quoteVolume: parseFloat(t.volCcy24h) * price,
        change24h: open24h > 0 ? ((price - open24h) / open24h) * 100 : 0,
        fundingRate: 0, // fetched per shortlist pair below
        spreadBps: mid > 0 ? ((ask - bid) / mid) * 10_000 : undefined,
      }
    })
    .filter((m): m is PairMarket & { instId: string } => m !== null)

  const shortlist = shortlistMarkets(markets) as (PairMarket & { instId: string })[]

  const evaluated = await mapLimit(shortlist, CONCURRENCY, async (m) => {
    try {
      const [klines, funding, oi] = await Promise.all([
        getJson<{ data: string[][] }>(
          `${OKX_BASE}/api/v5/market/candles?instId=${m.instId}&bar=4H&limit=260`
        ),
        getJson<{ data: any[] }>(
          `${OKX_BASE}/api/v5/public/funding-rate?instId=${m.instId}`
        ).catch(() => null),
        getJson<{ data: any[] }>(
          `${OKX_BASE}/api/v5/public/open-interest?instType=SWAP&instId=${m.instId}`
        ).catch(() => null),
      ])
      // OKX candles are newest-first: [ts, o, h, l, c, vol, ...]
      const candles: Candle[] = klines.data
        .map((k) => ({
          openTime: parseInt(k[0]),
          open: parseFloat(k[1]),
          high: parseFloat(k[2]),
          low: parseFloat(k[3]),
          close: parseFloat(k[4]),
          volume: parseFloat(k[5]),
        }))
        .sort((a, b) => a.openTime - b.openTime)
      const inst = instById.get(m.instId)
      const ctVal = parseFloat(inst?.ctVal ?? '1')
      const market: PairMarket = {
        ...m,
        fundingRate: funding?.data?.[0] ? parseFloat(funding.data[0].fundingRate) : 0,
        openInterestUsd: oi?.data?.[0] ? parseFloat(oi.data[0].oiUsd) : undefined,
      }
      // Approximate Binance filters from OKX instrument specs; the exact
      // Binance rejection (if any) is shown verbatim on order placement.
      const filters: SymbolFilters | undefined = inst
        ? {
            tickSize: parseFloat(inst.tickSz),
            stepSize: parseFloat(inst.lotSz) * ctVal,
            minQty: parseFloat(inst.minSz) * ctVal,
            minNotional: 5,
          }
        : undefined
      return evaluatePair(market, candles, now, filters)
    } catch {
      return null
    }
  })

  return finish(now, usdtSwaps.length, shortlist.length, evaluated, 'okx-fallback')
}

async function runScan(): Promise<ScanResult> {
  const now = Date.now()
  try {
    return await scanBinance(now)
  } catch (binanceError: any) {
    try {
      const result = await scanOkx(now)
      return { ...result, error: `Binance tidak terjangkau: ${binanceError?.message || binanceError}` }
    } catch (okxError: any) {
      throw new Error(
        `Binance: ${binanceError?.message || binanceError} · OKX fallback: ${okxError?.message || okxError}`
      )
    }
  }
}

export async function getScan(force = false): Promise<ScanResult> {
  if (!force && cache && Date.now() - cache.at < CACHE_MS) return cache.result
  if (!inflight) {
    inflight = runScan()
      .then((result) => {
        cache = { at: Date.now(), result }
        return result
      })
      .catch((e: any) => {
        if (cache) return { ...cache.result, stale: true, error: e?.message || 'Scan gagal' }
        throw e
      })
      .finally(() => {
        inflight = null
      })
  }
  return inflight
}
