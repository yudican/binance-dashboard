#!/usr/bin/env node
/**
 * Fixture tests for the Nexetro signal engine (no network).
 * Compiles lib/nexetro.ts with the repo TypeScript, then asserts trend,
 * zone, RR>=2, status, simulation fill/TP/SL/breakeven and order payload.
 */
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import assert from 'node:assert'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'nexetro-test-'))
execFileSync(
  path.join(root, 'node_modules', '.bin', 'tsc'),
  ['lib/nexetro.ts', '--module', 'commonjs', '--target', 'es2022', '--outDir', out],
  { cwd: root, stdio: 'inherit' }
)
const require = createRequire(import.meta.url)
const N = require(path.join(out, 'nexetro.js'))

let passed = 0
function check(name, fn) {
  fn()
  passed++
  console.log(`ok ${passed} - ${name}`)
}

/** Synthetic 4h candles: steady trend with swing waves. */
function makeCandles({ start = 100, drift = 0.35, wave = 2.2, n = 260, wick = 0.5 }) {
  const candles = []
  for (let i = 0; i < n; i++) {
    const mid = start + drift * i + Math.sin(i / 6) * wave
    const open = mid
    const close = mid + drift * 0.6
    candles.push({
      openTime: i * 4 * 3600_000,
      open,
      high: Math.max(open, close) + wick,
      low: Math.min(open, close) - wick,
      close,
      volume: 1000,
    })
  }
  return candles
}

const liquid = {
  symbol: 'TESTUSDT',
  quoteVolume: 200_000_000,
  change24h: 2,
  fundingRate: 0.0001,
  openInterestUsd: 50_000_000,
  spreadBps: 1,
}

check('uptrend pullback menghasilkan sinyal LONG RR>=2', () => {
  const candles = makeCandles({})
  const last = candles.at(-1).close
  const s = N.evaluatePair({ ...liquid, price: last }, candles, 1_000_000)
  assert.ok(s, 'signal expected')
  assert.equal(s.side, 'LONG')
  assert.ok(s.rr >= 2, `rr ${s.rr}`)
  assert.ok(s.stopLoss < s.entry && s.entry < s.takeProfit)
  assert.ok(s.entry >= s.entryZone[0] && s.entry <= s.entryZone[1])
  assert.ok(s.breakevenAt > s.entry && s.lockHalfRAt > s.breakevenAt)
})

check('downtrend menghasilkan sinyal SHORT', () => {
  // Mirror of the uptrend fixture = clean downtrend with lower highs/lows.
  const candles = makeCandles({}).map((c) => ({
    ...c,
    open: 400 - c.open,
    close: 400 - c.close,
    high: 400 - c.low,
    low: 400 - c.high,
  }))
  const last = candles.at(-1).close
  const s = N.evaluatePair({ ...liquid, price: last }, candles, 1_000_000)
  assert.ok(s, 'signal expected')
  assert.equal(s.side, 'SHORT')
  assert.ok(s.takeProfit < s.entry && s.entry < s.stopLoss)
  assert.ok(s.rr >= 2)
})

check('SL struktural menempel entry dilebarkan ke minimum 0,5xATR, RR wajar', () => {
  // CAPUSDT-like: last swing low sits right under the entry, so the raw
  // structural SL is only ~0.04xATR away and RR would print ~58.
  const candles = makeCandles({ wave: 4, wick: 1.5 })
  const a = N.atr(candles)
  const s = N.evaluatePair({ ...liquid, price: candles.at(-1).close * 0.97 }, candles, 1_000_000)
  assert.ok(s, 'signal expected')
  const risk = Math.abs(s.entry - s.stopLoss)
  assert.ok(Math.abs(risk - 0.5 * a) < 1e-9, `risk ${risk} vs 0.5xATR ${0.5 * a}`)
  assert.ok(s.rr >= 2 && s.rr < 10, `rr ${s.rr} harus masuk akal, bukan puluhan`)
  assert.ok(s.reasons.some((r) => r.includes('0,5×ATR')), 'alasan pelebaran SL tampil')
  // Mirror (SHORT) obeys the same minimum.
  const mirrored = candles.map((c) => ({
    ...c,
    open: 400 - c.open,
    close: 400 - c.close,
    high: 400 - c.low,
    low: 400 - c.high,
  }))
  const ms = N.evaluatePair(
    { ...liquid, price: mirrored.at(-1).close * 1.03 },
    mirrored,
    1_000_000
  )
  if (ms) assert.ok(Math.abs(ms.entry - ms.stopLoss) >= 0.5 * a - 1e-9)
  // A normal signal (structural SL already beyond the minimum) is untouched.
  const normal = makeCandles({})
  const ns = N.evaluatePair({ ...liquid, price: normal.at(-1).close }, normal, 1_000_000)
  assert.ok(ns)
  assert.ok(Math.abs(ns.entry - ns.stopLoss) > 0.5 * N.atr(normal))
  assert.ok(!ns.reasons.some((r) => r.includes('0,5×ATR')))
})

check('filter keamanan membuang pair illiquid/pump/funding ekstrem', () => {
  const candles = makeCandles({})
  const last = candles.at(-1).close
  assert.equal(N.evaluatePair({ ...liquid, price: last, quoteVolume: 1_000_000 }, candles), null)
  assert.equal(N.evaluatePair({ ...liquid, price: last, change24h: 18 }, candles), null)
  assert.equal(N.evaluatePair({ ...liquid, price: last, fundingRate: 0.005 }, candles), null)
  assert.equal(N.evaluatePair({ ...liquid, price: last, spreadBps: 30 }, candles), null)
})

check('status ready di zona, waiting jauh, expired lewat TP / umur >24 jam', () => {
  const candles = makeCandles({})
  const s = N.evaluatePair({ ...liquid, price: candles.at(-1).close }, candles, 1_000_000)
  assert.ok(s)
  assert.equal(N.refreshStatus(s, s.entry, 1_000_000), 'ready')
  assert.equal(N.refreshStatus(s, s.entryZone[1] * 1.02, 1_000_000), 'waiting')
  assert.equal(N.refreshStatus(s, s.takeProfit + 1, 1_000_000), 'expired')
  assert.equal(N.refreshStatus(s, s.entry, 1_000_000 + 25 * 3600_000), 'expired')
})

function fakeSignal(overrides = {}) {
  return {
    id: 'testusdt-long',
    symbol: 'TESTUSDT',
    side: 'LONG',
    status: 'waiting',
    grade: 'A',
    score: 75,
    price: 105,
    entryZone: [99, 101],
    entry: 100,
    stopLoss: 95,
    takeProfit: 112.5,
    rr: 2.5,
    distanceToZonePct: 3.8,
    breakevenAt: 107.5,
    lockHalfRAt: 110,
    ema9: 101,
    ema50: 99,
    ema200: 90,
    quoteVolume: 200_000_000,
    change24h: 2,
    fundingRate: 0.0001,
    reasons: [],
    invalidation: '',
    createdAt: 0,
    ...overrides,
  }
}

check('simulasi: fill di zona lalu TP = +RR', () => {
  let t = N.simFromSignal(fakeSignal())
  t = N.advanceSim(t, 105, 1000)
  assert.equal(t.status, 'waiting-fill')
  t = N.advanceSim(t, 100.5, 2000)
  assert.equal(t.status, 'running')
  t = N.advanceSim(t, 113, 3000)
  assert.equal(t.status, 'tp')
  assert.equal(t.resultR, 2.5)
})

check('simulasi: SL langsung = -1R', () => {
  let t = N.simFromSignal(fakeSignal())
  t = N.advanceSim(t, 100, 1000)
  t = N.advanceSim(t, 94, 2000)
  assert.equal(t.status, 'sl')
  assert.equal(t.resultR, -1)
})

check('simulasi: +1,5R kunci breakeven, balik ke entry keluar 0R', () => {
  let t = N.simFromSignal(fakeSignal())
  t = N.advanceSim(t, 100, 1000)
  t = N.advanceSim(t, 107.5, 2000)
  assert.equal(t.status, 'be-locked')
  assert.equal(t.effectiveStop, 100)
  t = N.advanceSim(t, 99.9, 3000)
  assert.equal(t.status, 'breakeven')
  assert.equal(t.resultR, 0)
})

check('simulasi: +2R kunci +0,5R', () => {
  let t = N.simFromSignal(fakeSignal())
  t = N.advanceSim(t, 100, 1000)
  t = N.advanceSim(t, 110, 2000)
  assert.equal(t.status, 'half-r-locked')
  assert.equal(t.effectiveStop, 102.5)
  t = N.advanceSim(t, 102.4, 3000)
  assert.equal(t.status, 'breakeven')
  assert.equal(t.resultR, 0.5)
})

check('simulasi: harga ke TP tanpa fill = kedaluwarsa 0R', () => {
  let t = N.simFromSignal(fakeSignal())
  t = N.advanceSim(t, 113, 1000)
  assert.equal(t.status, 'expired')
  assert.equal(t.resultR, 0)
})

check('statistik simulasi winrate + total R', () => {
  const stats = N.simStats([
    { status: 'tp', resultR: 2.5 },
    { status: 'sl', resultR: -1 },
    { status: 'breakeven', resultR: 0.5 },
    { status: 'running' },
    { status: 'waiting-fill' },
  ])
  assert.equal(stats.closed, 3)
  assert.equal(stats.wins, 2)
  assert.equal(stats.totalR, 2)
  assert.equal(stats.running, 1)
})

check('payload order: qty dari risiko, leverage maks 3x, rounding filter', () => {
  const s = fakeSignal({
    filters: { tickSize: 0.01, stepSize: 0.001, minQty: 0.001, minNotional: 5 },
  })
  const plan = N.buildOrderPlan(s, 25, 10)
  assert.equal(plan.side, 'BUY')
  assert.equal(plan.leverage, 3)
  assert.equal(plan.marginType, 'ISOLATED')
  assert.equal(plan.quantity, 5) // 25 / |100-95|
  assert.equal(plan.notional, 500)
  assert.equal(plan.riskUsdt, 25)
})

check('payload order: risiko terlalu kecil untuk minNotional ditolak jelas', () => {
  const s = fakeSignal({
    filters: { tickSize: 0.01, stepSize: 0.001, minQty: 0.001, minNotional: 5 },
  })
  assert.throws(() => N.buildOrderPlan(s, 0.1, 3), /di bawah minimum/)
  assert.throws(() => N.buildOrderPlan(fakeSignal({ status: 'expired' }), 25, 3), /kedaluwarsa/)
})

check('simulasi: seed sinyal sama 3x entry bergeser tipis = 1 trade, level terbaru', () => {
  let sim = []
  sim = N.seedSimTrades(sim, [fakeSignal({ createdAt: 1000, entry: 100, entryZone: [99, 101] })])
  sim = N.seedSimTrades(sim, [fakeSignal({ createdAt: 2000, entry: 100.2, entryZone: [99.2, 101.2] })])
  sim = N.seedSimTrades(sim, [fakeSignal({ createdAt: 3000, entry: 100.4, entryZone: [99.4, 101.4] })])
  assert.equal(sim.length, 1)
  assert.equal(sim[0].status, 'waiting-fill')
  assert.equal(sim[0].entry, 100.4) // level diperbarui ke sinyal terbaru
  assert.equal(sim[0].createdAt, 1000) // umur asli dipertahankan untuk kedaluwarsa 24 jam
})

check('simulasi: pair+arah sama saat berjalan tidak menambah trade', () => {
  let sim = N.seedSimTrades([], [fakeSignal({ createdAt: 1000 })])
  sim = sim.map((t) => N.advanceSim(t, 100, 1500)) // fill di zona
  assert.equal(sim[0].status, 'running')
  sim = N.seedSimTrades(sim, [fakeSignal({ createdAt: 2000, entry: 100.3 })])
  sim = N.seedSimTrades(sim, [fakeSignal({ createdAt: 3000, entry: 100.6 })])
  assert.equal(sim.length, 1)
  assert.equal(sim[0].entry, 100) // level posisi berjalan tidak digeser sinyal baru
})

check('simulasi: setelah selesai boleh seed lagi, sinyal lama yang sama tidak bangkit', () => {
  let sim = N.seedSimTrades([], [fakeSignal({ createdAt: 1000 })])
  sim = sim.map((t) => N.advanceSim(N.advanceSim(t, 100, 1500), 113, 2000)) // TP
  assert.equal(sim[0].status, 'tp')
  // Refresh dengan snapshot sinyal yang sama persis: tidak seed ulang.
  sim = N.seedSimTrades(sim, [fakeSignal({ createdAt: 1000 })])
  assert.equal(sim.length, 1)
  // Sinyal baru (scan berikutnya) pair+arah sama: boleh masuk.
  sim = N.seedSimTrades(sim, [fakeSignal({ createdAt: 5000, entry: 101 })])
  assert.equal(sim.length, 2)
  assert.equal(sim.filter((t) => N.isSimActive(t)).length, 1)
  assert.equal(sim.find((t) => N.isSimActive(t)).entry, 101)
})

check('simulasi: migrasi dedupe data lama, riwayat selesai dipertahankan', () => {
  const mk = (over) => ({ ...N.simFromSignal(fakeSignal()), ...over })
  const stored = [
    // ICP-style: 3 posisi berjalan pair+arah sama, pertahankan yang paling awal fill.
    mk({ id: 'a-3', status: 'running', createdAt: 3000, filledAt: 3500, entry: 100.4 }),
    mk({ id: 'a-1', status: 'running', createdAt: 1000, filledAt: 1500, entry: 100 }),
    mk({ id: 'a-2', status: 'waiting-fill', createdAt: 2000, entry: 100.2 }),
    // Pair lain: 3 menunggu fill, pertahankan yang terbaru.
    mk({ id: 'b-1', symbol: 'OTHERUSDT', status: 'waiting-fill', createdAt: 1000, entry: 50 }),
    mk({ id: 'b-3', symbol: 'OTHERUSDT', status: 'waiting-fill', createdAt: 3000, entry: 52 }),
    mk({ id: 'b-2', symbol: 'OTHERUSDT', status: 'waiting-fill', createdAt: 2000, entry: 51 }),
    // Riwayat selesai pair sama tidak boleh dihapus.
    mk({ id: 'a-0', status: 'tp', createdAt: 100, filledAt: 200, closedAt: 300, resultR: 2.5 }),
    mk({ id: 'a-00', status: 'sl', createdAt: 50, filledAt: 60, closedAt: 70, resultR: -1 }),
  ]
  const deduped = N.dedupeSimTrades(stored)
  assert.deepEqual(
    deduped.map((t) => t.id).sort(),
    ['a-0', 'a-00', 'a-1', 'b-3']
  )
  const stats = N.simStats(deduped)
  assert.equal(stats.closed, 2) // statistik riwayat tidak berubah/dobel
  assert.equal(stats.totalR, 1.5)
  assert.equal(stats.running, 1)
  assert.equal(stats.waiting, 1)
})

console.log(`\n${passed} test lulus`)
